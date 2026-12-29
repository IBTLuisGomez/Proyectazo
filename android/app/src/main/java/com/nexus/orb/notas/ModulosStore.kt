package com.nexus.orb.notas

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.ChronoUnit

data class Habito(
    val id: String,
    val nombre: String,
    val emoji: String,
    val med: Boolean,
    val discreto: Boolean,
    val hechoHoy: Boolean,
    val racha: Int,
    val porSemana: Boolean
)

data class Evento(
    val id: String,
    val titulo: String,
    val inicio: Long,
    val fin: Long,
    val todoElDia: Boolean,
    val libre: Boolean,
    val lugar: String
)

/**
 * Copia local de los módulos Hábitos y Agenda para sus widgets (con la app cerrada y sin red).
 *
 * - La app web entrega los documentos al cambiar (NexusNative.publishHabitos / publishAgenda) junto con
 *   si el módulo está encendido. Con la app cerrada, [NotasSync] los trae de GET/POST /api/sync.
 * - Lo marcado en el widget de hábitos viaja en la cola de [NotasStore] (operación «habito»), así que
 *   la recoge la app web al abrirse igual que lo de las listas. Aquí se aplica encima para pintarlo ya.
 *
 * La lógica de «toca hoy», «hecho» y racha es la de HabitosCore (js/app/modulos/habitos.js).
 */
object ModulosStore {
    private const val PREFS = "NexusModulos"
    private const val KEY_HABITS = "habits"
    private const val KEY_HABITS_ON = "habits_on"
    private const val KEY_EVENTS = "events"
    private const val KEY_EVENTS_ON = "events_on"
    private const val KEY_PULL_AT = "pull_at"
    const val OP_HABITO = "habito"

    private const val DIAS_GUARDADOS = 400

    private val lock = Any()

    private fun prefs(context: Context): SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun parseArray(text: String?): JSONArray =
        try { JSONArray(text ?: "[]") } catch (e: Exception) { JSONArray() }

    // ---------------- Escritura ----------------

    /** Lo que publica la app web: {"activo": bool, "habits": [...]} o {"activo": bool, "events": [...]}. */
    fun publicar(context: Context, json: String, clave: String) {
        val datos = try { JSONObject(json) } catch (e: Exception) { return }
        val docs = datos.optJSONArray(clave) ?: JSONArray()
        val on = if (clave == KEY_HABITS) KEY_HABITS_ON else KEY_EVENTS_ON
        synchronized(lock) {
            prefs(context).edit().putString(clave, docs.toString()).putBoolean(on, datos.optBoolean("activo", true)).apply()
        }
    }

    fun publicarHabitos(context: Context, json: String) = publicar(context, json, KEY_HABITS)

    fun publicarAgenda(context: Context, json: String) = publicar(context, json, KEY_EVENTS)

    /** Respuesta de /api/sync: se quedan solo los módulos. No cambia si el módulo está encendido (eso lo dice la web). */
    fun guardarDesdeServidor(context: Context, body: String) {
        val modulos = try { JSONObject(body).optJSONObject("modulos") } catch (e: Exception) { null } ?: return
        synchronized(lock) {
            val edit = prefs(context).edit().putLong(KEY_PULL_AT, System.currentTimeMillis())
            modulos.optJSONArray(KEY_HABITS)?.let { edit.putString(KEY_HABITS, it.toString()) }
            modulos.optJSONArray(KEY_EVENTS)?.let { edit.putString(KEY_EVENTS, it.toString()) }
            edit.apply()
        }
    }

    fun ultimaDescarga(context: Context): Long = prefs(context).getLong(KEY_PULL_AT, 0L)

    /** Marca (o desmarca) hoy un hábito desde el widget. */
    fun marcarHoy(context: Context, habitId: String, done: Boolean) {
        NotasStore.addOperacion(context, JSONObject()
            .put("type", OP_HABITO).put("habitId", habitId).put("day", claveDia(LocalDate.now())).put("done", done))
    }

    /**
     * El documento completo, con la marca de la operación, para enviarlo a POST /api/sync.
     * Lleva su propio updatedAt (no uno nuevo): así el servidor no pisa un cambio de nombre hecho en otro
     * dispositivo y, como las marcas se mezclan día a día, la marca llega igualmente. null si ya no existe.
     */
    fun docParaEnviar(context: Context, op: JSONObject): JSONObject? = synchronized(lock) {
        val doc = buscar(parseArray(prefs(context).getString(KEY_HABITS, "[]")), op.optString("habitId")) ?: return null
        if (doc.optBoolean("deleted")) return null
        val copia = JSONObject(doc.toString())
        aplicarMarca(copia, op)
        copia
    }

    // ---------------- Lectura: hábitos ----------------

    fun habitosActivo(context: Context): Boolean = prefs(context).getBoolean(KEY_HABITS_ON, true)

    fun hayHabitos(context: Context): Boolean = prefs(context).contains(KEY_HABITS)

    /** Lo que toca hoy: primero lo que falta (la medicación antes), después lo ya hecho hoy. */
    fun habitosDeHoy(context: Context): List<Habito> {
        val docs = synchronized(lock) { parseArray(prefs(context).getString(KEY_HABITS, "[]")) }
        // Lo marcado en el widget que aún no salió hacia el servidor
        for (op in NotasStore.ops(context)) {
            if (op.optString("type") == OP_HABITO) buscar(docs, op.optString("habitId"))?.let { aplicarMarca(it, op) }
        }
        val hoy = LocalDate.now()
        val clave = claveDia(hoy)
        val faltan = mutableListOf<Habito>()
        val hechos = mutableListOf<Habito>()
        for (i in 0 until docs.length()) {
            val h = docs.optJSONObject(i) ?: continue
            if (h.optBoolean("deleted") || h.optString("id").isBlank() || h.optString("name").isBlank()) continue
            val item = Habito(
                id = h.optString("id"), nombre = h.optString("name"), emoji = h.optString("emoji").ifBlank { "🌱" },
                med = h.optBoolean("med"), discreto = h.optBoolean("discreet"),
                hechoHoy = hecho(h, clave), racha = racha(h, hoy), porSemana = h.optInt("perWeek", 0) > 0
            )
            when {
                faltaHoy(h, hoy) -> faltan.add(item)
                item.hechoHoy -> hechos.add(item)
            }
        }
        return faltan.sortedByDescending { it.med } + hechos
    }

    // ---------------- Lectura: agenda ----------------

    fun agendaActivo(context: Context): Boolean = prefs(context).getBoolean(KEY_EVENTS_ON, true)

    fun hayAgenda(context: Context): Boolean = prefs(context).contains(KEY_EVENTS)

    /** Eventos que aún no han terminado, por hora de inicio (como AgendaCore.vivos). */
    fun eventosPendientes(context: Context, ahora: Long): List<Evento> {
        val docs = synchronized(lock) { parseArray(prefs(context).getString(KEY_EVENTS, "[]")) }
        val out = mutableListOf<Evento>()
        for (i in 0 until docs.length()) {
            val d = docs.optJSONObject(i) ?: continue
            if (d.optBoolean("deleted") || d.optBoolean("oculto")) continue
            val inicio = instante(d.optString("start")) ?: continue
            val fin = instante(d.optString("end"))?.takeIf { it > inicio } ?: (inicio + 60 * 60_000L)
            if (fin <= ahora) continue
            out.add(Evento(d.optString("id"), d.optString("title").ifBlank { "(sin título)" }, inicio, fin,
                d.optBoolean("allDay"), d.optBoolean("free"), d.optString("place")))
        }
        return out.sortedBy { it.inicio }
    }

    // ---------------- La lógica de HabitosCore ----------------

    fun claveDia(dia: LocalDate): String = dia.toString() // AAAA-MM-DD

    // getDay() de JavaScript: 0 = domingo … 6 = sábado
    private fun diaJs(dia: LocalDate): Int = dia.dayOfWeek.value % 7

    private fun enPausa(h: JSONObject, clave: String): Boolean {
        val pausa = h.optJSONObject("pause") ?: return false
        val desde = pausa.optString("from")
        val hasta = pausa.optString("to")
        return esClave(desde) && esClave(hasta) && clave >= desde && clave <= hasta
    }

    private val CLAVE = Regex("^\\d{4}-\\d{2}-\\d{2}$")

    private val HORA = Regex("^\\d{2}:\\d{2}$")

    private fun esClave(v: String): Boolean = CLAVE.matches(v)

    private fun toca(h: JSONObject, dia: LocalDate): Boolean {
        if (enPausa(h, claveDia(dia))) return false
        if (h.optInt("perWeek", 0) > 0) return true
        val dias = h.optJSONArray("days") ?: return true
        if (dias.length() == 0) return true
        val hoy = diaJs(dia)
        return (0 until dias.length()).any { dias.optInt(it, -1) == hoy }
    }

    private fun hecho(h: JSONObject, clave: String): Boolean =
        h.optJSONObject("marks")?.optJSONObject(clave)?.optBoolean("done") == true

    private fun lunesDe(dia: LocalDate): LocalDate = dia.minusDays((dia.dayOfWeek.value - 1).toLong())

    private fun hechosSemana(h: JSONObject, dia: LocalDate): Int {
        var n = 0
        var d = lunesDe(dia)
        while (!d.isAfter(dia)) {
            if (hecho(h, claveDia(d))) n++
            d = d.plusDays(1)
        }
        return n
    }

    private fun faltaHoy(h: JSONObject, hoy: LocalDate): Boolean {
        val veces = h.optInt("perWeek", 0)
        return toca(h, hoy) && !hecho(h, claveDia(hoy)) && (veces <= 0 || hechosSemana(h, hoy) < veces)
    }

    /** Periodos seguidos hechos; un fallo suelto no rompe la racha, dos seguidos sí. El de hoy sin hacer no cuenta. */
    private fun racha(h: JSONObject, hoy: LocalDate): Int {
        var n = 0
        var fallos = 0
        for (p in periodos(h, hoy)) {
            if (p == 1) { n++; fallos = 0 } else if (p == -1 && ++fallos >= 2) break
        }
        return n
    }

    // 1 = hecho, -1 = fallo, 0 = neutro (no tocaba, en pausa o periodo aún abierto)
    private fun periodos(h: JSONObject, hoy: LocalDate): Sequence<Int> = sequence {
        val veces = h.optInt("perWeek", 0)
        if (veces <= 0) {
            for (i in 0 until DIAS_GUARDADOS) {
                val d = hoy.minusDays(i.toLong())
                yield(when {
                    !toca(h, d) -> 0
                    hecho(h, claveDia(d)) -> 1
                    i == 0 -> 0
                    else -> -1
                })
            }
            return@sequence
        }
        val lunes = lunesDe(hoy)
        var w = 0
        while (w * 7 < DIAS_GUARDADOS) {
            val inicio = lunes.minusWeeks(w.toLong())
            val fin = if (w == 0) hoy else inicio.plusDays(6)
            val pausados = (0..6).count { enPausa(h, claveDia(inicio.plusDays(it.toLong()))) }
            yield(when {
                hechosSemana(h, fin) >= veces -> 1
                w == 0 || pausados > 0 -> 0
                else -> -1
            })
            w++
        }
    }

    // ---------------- Utilidades ----------------

    private fun aplicarMarca(doc: JSONObject, op: JSONObject) {
        val clave = op.optString("day")
        val at = op.optString("at")
        if (!esClave(clave)) return
        // Una toma concreta (varias horas al día) lleva su hora en la clave, como HabitosCore.claveToma
        val hora = op.optString("hora")
        val toma = if (HORA.matches(hora)) "$clave@$hora" else clave
        val marks = doc.optJSONObject("marks") ?: JSONObject().also { doc.put("marks", it) }
        val actual = marks.optJSONObject(toma)
        // Fechas ISO en UTC con el mismo formato: se comparan como texto (gana la más reciente)
        if (actual != null && actual.optString("at") > at) return
        marks.put(toma, JSONObject().put("done", op.optBoolean("done")).put("at", at))
    }

    private fun buscar(array: JSONArray, id: String): JSONObject? {
        if (id.isBlank()) return null
        for (i in 0 until array.length()) {
            val item = array.optJSONObject(i) ?: continue
            if (item.optString("id") == id) return item
        }
        return null
    }

    private fun instante(iso: String): Long? =
        try {
            Instant.parse(iso).toEpochMilli()
        } catch (e: Exception) {
            // Sin zona («2026-12-11T10:00:00»): hora local del teléfono, como hace new Date() en la web
            try { java.time.LocalDateTime.parse(iso).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli() } catch (e2: Exception) { null }
        }

    fun diasHasta(ms: Long): Long =
        ChronoUnit.DAYS.between(LocalDate.now(), Instant.ofEpochMilli(ms).atZone(ZoneId.systemDefault()).toLocalDate())
}
