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
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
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
 */
object AvisosNativos {
    private const val PREFS = "nexus_avisos"
    private const val CLAVE = "lista"
    const val CANAL = "avisos"
    const val ACCION = "com.nexus.orb.AVISO"
    private const val MAX = 1000
    private const val TARDE_MAX_MS = 2 * 60 * 60_000L  // más de 2 h tarde (teléfono apagado): no se avisa
    private const val HORIZONTE_MS = 32L * 24 * 60 * 60_000L

    /** Vistas a las que puede llevar un aviso (como las del servidor en push.py). */
    val VISTAS = setOf("ahora", "hacer", "notas", "mod-personas", "mod-finanzas", "mod-agenda", "mod-habitos")

    data class Aviso(val id: String, val titulo: String, val texto: String, val at: Long, val vista: String)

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
            out.add(Aviso(id, titulo, o.optString("body").take(500), at, vista))
        }
        return out.sortedBy { it.at }.take(MAX)
    }

    private fun guardar(ctx: Context, avisos: List<Aviso>) {
        val array = JSONArray()
        avisos.forEach { a ->
            array.put(JSONObject().put("id", a.id).put("title", a.titulo).put("body", a.texto).put("at", a.at).put("vista", a.vista))
        }
        prefs(ctx).edit().putString(CLAVE, array.toString()).apply()
    }

    private fun leer(ctx: Context): List<Aviso> {
        val array = try { JSONArray(prefs(ctx).getString(CLAVE, "[]")) } catch (e: Exception) { JSONArray() }
        return (0 until array.length()).mapNotNull { i ->
            val o = array.optJSONObject(i) ?: return@mapNotNull null
            Aviso(o.optString("id"), o.optString("title"), o.optString("body"), o.optLong("at"), o.optString("vista"))
        }
    }

    /** Sustituye todos los avisos pendientes por los de la web. */
    fun reemplazar(ctx: Context, json: String) {
        guardar(ctx, parsear(json, System.currentTimeMillis()))
        armar(ctx)
    }

    /** Al cerrar sesión: nada de los avisos de esa cuenta se queda en el teléfono. */
    fun borrarTodo(ctx: Context) {
        prefs(ctx).edit().remove(CLAVE).apply()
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
        val proximo = leer(ctx).minByOrNull { it.at } ?: return
        try {
            if (exactasPermitidas(ctx)) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, proximo.at, pi)
            else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, proximo.at, pi)
        } catch (e: SecurityException) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, proximo.at, pi)
        }
    }

    /** Suena la alarma: muestra lo que toca (no lo muy atrasado), lo quita de la lista y arma la siguiente. */
    fun disparar(ctx: Context) {
        val ahora = System.currentTimeMillis()
        val (tocan, quedan) = leer(ctx).partition { it.at <= ahora + 30_000 }
        tocan.filter { it.at >= ahora - TARDE_MAX_MS }.forEach { mostrar(ctx, it) }
        guardar(ctx, quedan)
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
        val n = NotificationCompat.Builder(ctx, CANAL)
            .setSmallIcon(R.drawable.ic_aviso)
            .setContentTitle(aviso.titulo)
            .setContentText(aviso.texto.ifBlank { null })
            .setStyle(NotificationCompat.BigTextStyle().bigText(aviso.texto))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setAutoCancel(true)
            .setContentIntent(pi)
            .build()
        try {
            // Misma etiqueta = mismo aviso: no se apila dos veces
            NotificationManagerCompat.from(ctx).notify(aviso.id, 1, n)
        } catch (e: SecurityException) { /* permiso retirado entre medias */ }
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
