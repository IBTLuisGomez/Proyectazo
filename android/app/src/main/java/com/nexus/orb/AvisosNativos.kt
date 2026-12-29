package com.nexus.orb

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.nexus.orb.notas.ModulosStore
import com.nexus.orb.notas.NotasStore
import com.nexus.orb.notas.NotasSync
import org.json.JSONArray
import org.json.JSONObject

/**
 * Avisos de Nexus en la app de Android (hábitos, tareas, agenda, notas, cumpleaños y cobros).
 *
 * El WebView no recibe Web Push, así que la web calcula los avisos de los próximos días
 * (js/app/features/avisos-nativos.js) y los deja aquí con [reemplazar]. Se guardan en el teléfono y se
 * arma UNA alarma para el más cercano; al sonar se muestran los que tocan y se arma la siguiente.
 * Así no se choca con el tope de alarmas de Android y sobreviven a reiniciar el teléfono ([AvisoReceiver]).
 * No hace falta red ni que la app esté abierta.
 *
 * «✓ Hecho» y «+15 min» se resuelven sin abrir la app: lo hecho entra en la misma cola que los widgets
 * ([NotasStore]) y lo pospuesto se guarda aparte, porque la web sustituye la lista entera al recalcular.
 */
object AvisosNativos {
    private const val PREFS = "nexus_avisos"
    private const val CLAVE = "lista"
    private const val CLAVE_POSPUESTOS = "pospuestos"
    const val CANAL = "avisos"
    const val ACCION = "com.nexus.orb.AVISO"
    const val ACCION_HECHO = "com.nexus.orb.AVISO_HECHO"
    const val ACCION_POSPONER = "com.nexus.orb.AVISO_POSPONER"
    const val EXTRA_AVISO = "aviso"
    private const val POSPONER_MS = 15 * 60_000L
    private const val MAX = 1000
    private const val TARDE_MAX_MS = 2 * 60 * 60_000L  // más de 2 h tarde (teléfono apagado): no se avisa
    private const val HORIZONTE_MS = 32L * 24 * 60 * 60_000L

    /** Vistas a las que puede llevar un aviso (como las del servidor en push.py). */
    val VISTAS = setOf("ahora", "hacer", "notas", "mod-personas", "mod-finanzas", "mod-agenda", "mod-habitos")

    data class Aviso(val id: String, val titulo: String, val texto: String, val at: Long, val vista: String,
                     /** A qué se refiere, en JSON (tarea, pensamiento o hábito). Vacío = sin botones. */
                     val accion: String = "")

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** Lee la lista que manda la web: [{id, title, body, at, vista}]. Lo que no encaja se descarta. */
    fun parsear(json: String, ahora: Long): List<Aviso> {
        val array = try { JSONArray(json) } catch (e: Exception) { return emptyList() }
        val vistos = HashSet<String>()
        val out = ArrayList<Aviso>()
        for (i in 0 until array.length()) {
            val o = array.optJSONObject(i) ?: continue
            val id = o.optString("id").take(160)
            val titulo = o.optString("title").trim().take(200)
            val at = o.optLong("at", 0L)
            if (id.isEmpty() || titulo.isEmpty() || at <= ahora || at > ahora + HORIZONTE_MS || !vistos.add(id)) continue
            val vista = o.optString("vista").takeIf { it in VISTAS } ?: "ahora"
            out.add(Aviso(id, titulo, o.optString("body").take(500), at, vista, o.optJSONObject("accion")?.toString() ?: ""))
        }
        return out.sortedBy { it.at }.take(MAX)
    }

    private fun aJson(a: Aviso): JSONObject = JSONObject().put("id", a.id).put("title", a.titulo).put("body", a.texto)
        .put("at", a.at).put("vista", a.vista).put("accion", a.accion)

    private fun deJson(o: JSONObject): Aviso =
        Aviso(o.optString("id"), o.optString("title"), o.optString("body"), o.optLong("at"), o.optString("vista"), o.optString("accion"))

    private fun guardar(ctx: Context, avisos: List<Aviso>, clave: String = CLAVE) {
        val array = JSONArray()
        avisos.forEach { array.put(aJson(it)) }
        prefs(ctx).edit().putString(clave, array.toString()).apply()
    }

    private fun leer(ctx: Context, clave: String = CLAVE): List<Aviso> {
        val array = try { JSONArray(prefs(ctx).getString(clave, "[]")) } catch (e: Exception) { JSONArray() }
        return (0 until array.length()).mapNotNull { i -> array.optJSONObject(i)?.let { deJson(it) } }
    }

    private fun accionDe(aviso: Aviso): JSONObject? =
        if (aviso.accion.isEmpty()) null else try { JSONObject(aviso.accion) } catch (e: Exception) { null }

    /** «✓ Hecho»: se apunta en la cola de los widgets y se callan los demás avisos de lo mismo. true si había algo que marcar. */
    @Synchronized
    fun hecho(ctx: Context, aviso: Aviso): Boolean {
        cerrar(ctx, aviso.id)
        val accion = accionDe(aviso) ?: return false
        when (accion.optString("tipo")) {
            "tarea" -> NotasStore.addTareaHecha(ctx, accion.optString("projectId"), accion.optString("taskId"))
            "pensamiento" -> NotasStore.addOperacion(ctx, JSONObject().put("type", "pensamiento_hecho").put("id", accion.optString("id")))
            "habito" -> NotasStore.addOperacion(ctx, JSONObject().put("type", ModulosStore.OP_HABITO)
                .put("habitId", accion.optString("habitId")).put("day", accion.optString("day"))
                .put("hora", accion.optString("hora")).put("done", true))
            else -> return false
        }
        guardar(ctx, leer(ctx).filter { it.accion != aviso.accion })
        guardar(ctx, leer(ctx, CLAVE_POSPUESTOS).filter { it.accion != aviso.accion }, CLAVE_POSPUESTOS)
        armar(ctx)
        return true
    }

    /** «+15 min»: el mismo aviso, otra vez dentro de un rato. Repetirlo lo mueve, no lo duplica. */
    @Synchronized
    fun posponer(ctx: Context, aviso: Aviso) {
        cerrar(ctx, aviso.id)
        guardar(ctx, leer(ctx, CLAVE_POSPUESTOS).filter { it.id != aviso.id } +
            aviso.copy(at = System.currentTimeMillis() + POSPONER_MS), CLAVE_POSPUESTOS)
        armar(ctx)
    }

    /** Lo pospuesto, para que la web quite lo que ya se hizo en otro sitio. */
    fun pospuestos(ctx: Context): JSONArray {
        val array = JSONArray()
        leer(ctx, CLAVE_POSPUESTOS).forEach { array.put(JSONObject().put("id", it.id).put("accion", accionDe(it))) }
        return array
    }

    @Synchronized
    fun quitarPospuestos(ctx: Context, ids: Set<String>) {
        guardar(ctx, leer(ctx, CLAVE_POSPUESTOS).filter { it.id !in ids }, CLAVE_POSPUESTOS)
        armar(ctx)
    }

    private fun cerrar(ctx: Context, id: String) = NotificationManagerCompat.from(ctx).cancel(id, 1)

    fun deIntent(intent: Intent): Aviso? =
        try { intent.getStringExtra(EXTRA_AVISO)?.let { deJson(JSONObject(it)) }?.takeIf { it.id.isNotEmpty() } } catch (e: Exception) { null }

    /** Sustituye todos los avisos pendientes por los de la web (lo pospuesto sigue aparte). */
    @Synchronized
    fun reemplazar(ctx: Context, json: String) {
        guardar(ctx, parsear(json, System.currentTimeMillis()))
        armar(ctx)
    }

    /** Al cerrar sesión: nada de los avisos de esa cuenta se queda en el teléfono. */
    fun borrarTodo(ctx: Context) {
        prefs(ctx).edit().remove(CLAVE).remove(CLAVE_POSPUESTOS).apply()
        armar(ctx)
    }

    fun cuantos(ctx: Context): Int = leer(ctx).size

    private fun intentAlarma(ctx: Context): PendingIntent =
        PendingIntent.getBroadcast(ctx, 0, Intent(ctx, AvisoReceiver::class.java).setAction(ACCION),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

    fun exactasPermitidas(ctx: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
        val am = ctx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return false
        return am.canScheduleExactAlarms()
    }

    /** Una sola alarma: la del aviso más cercano. Sin permiso de alarmas exactas, puede llegar unos minutos tarde. */
    fun armar(ctx: Context) {
        val am = ctx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        val pi = intentAlarma(ctx)
        am.cancel(pi)
        val proximo = (leer(ctx) + leer(ctx, CLAVE_POSPUESTOS)).minByOrNull { it.at } ?: return
        try {
            if (exactasPermitidas(ctx)) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, proximo.at, pi)
            else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, proximo.at, pi)
        } catch (e: SecurityException) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, proximo.at, pi)
        }
    }

    /** Suena la alarma: muestra lo que toca (no lo muy atrasado), lo quita de la lista y arma la siguiente. */
    @Synchronized
    fun disparar(ctx: Context) {
        val ahora = System.currentTimeMillis()
        for (clave in listOf(CLAVE, CLAVE_POSPUESTOS)) {
            val (tocan, quedan) = leer(ctx, clave).partition { it.at <= ahora + 30_000 }
            tocan.filter { it.at >= ahora - TARDE_MAX_MS }.forEach { mostrar(ctx, it) }
            guardar(ctx, quedan, clave)
        }
        armar(ctx)
    }

    fun notificacionesPermitidas(ctx: Context): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return false
        return NotificationManagerCompat.from(ctx).areNotificationsEnabled()
    }

    private fun crearCanal(ctx: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = ctx.getSystemService(NotificationManager::class.java) ?: return
        if (nm.getNotificationChannel(CANAL) != null) return
        nm.createNotificationChannel(NotificationChannel(CANAL, "Avisos", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "Hábitos, tareas, agenda, notas, cumpleaños y cobros"
        })
    }

    fun mostrar(ctx: Context, aviso: Aviso) {
        if (!notificacionesPermitidas(ctx)) return
        crearCanal(ctx)
        val abrir = Intent(ctx, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra(MainActivity.EXTRA_OPEN_VIEW, aviso.vista)
        val pi = PendingIntent.getActivity(ctx, aviso.id.hashCode(), abrir, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val accion = accionDe(aviso)
        val boton = { que: String ->
            // El dato (Uri) distingue cada aviso: dos notificaciones a la vez no comparten botón
            PendingIntent.getBroadcast(ctx, 0, Intent(ctx, AvisoAccionReceiver::class.java).setAction(que)
                .setData(Uri.fromParts("nexus-aviso", aviso.id, null)).putExtra(EXTRA_AVISO, aJson(aviso).toString()),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        }
        val n = NotificationCompat.Builder(ctx, CANAL)
            .setSmallIcon(R.drawable.ic_aviso)
            .setContentTitle(aviso.titulo)
            .setContentText(aviso.texto.ifBlank { null })
            .setStyle(NotificationCompat.BigTextStyle().bigText(aviso.texto))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setAutoCancel(true)
            .setContentIntent(pi)
            .apply {
                if (accion != null) {
                    // «Volver a preguntar» no da la tarea por hecha con un toque
                    if (!accion.optBoolean("soloPosponer")) addAction(0, "✓ Hecho", boton(ACCION_HECHO))
                    addAction(0, "+15 min", boton(ACCION_POSPONER))
                }
            }
            .build()
        try {
            // Misma etiqueta = mismo aviso: no se apila dos veces
            NotificationManagerCompat.from(ctx).notify(aviso.id, 1, n)
        } catch (e: SecurityException) { /* permiso retirado entre medias */ }
    }
}

/** Botones de la notificación. No exportado: solo los puede pulsar la propia notificación. */
class AvisoAccionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val aviso = AvisosNativos.deIntent(intent) ?: return
        when (intent.action) {
            AvisosNativos.ACCION_HECHO -> if (AvisosNativos.hecho(context, aviso)) NotasSync.enqueue(context, goAsync())
            AvisosNativos.ACCION_POSPONER -> AvisosNativos.posponer(context, aviso)
        }
    }
}

/** La alarma de [AvisosNativos] y, tras reiniciar o cambiar la hora, volver a armarla. */
class AvisoReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            AvisosNativos.ACCION -> AvisosNativos.disparar(context)
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED, Intent.ACTION_TIME_CHANGED,
            Intent.ACTION_TIMEZONE_CHANGED, "android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED" -> AvisosNativos.armar(context)
        }
    }
}
