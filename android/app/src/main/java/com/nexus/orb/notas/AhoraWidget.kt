package com.nexus.orb.notas

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.text.format.DateFormat
import android.view.View
import android.widget.RemoteViews
import com.nexus.orb.MainActivity
import com.nexus.orb.R
import org.json.JSONObject
import java.util.Date

/**
 * Widget «Ahora»: la única tarea que propone la pantalla Ahora. La calcula la app web (energía,
 * contexto, agenda) y la entrega por NexusNative.publishAhora; aquí solo se guarda y se pinta.
 */
object AhoraWidget {
    private const val PREFS = "nexus_ahora_widget"
    private const val KEY_JSON = "json"
    private const val KEY_AT = "at"

    // Pasadas unas horas, la propuesta puede no valer: se avisa en vez de mostrarla como actual
    private const val CADUCA_MS = 6 * 60 * 60 * 1000L

    fun guardar(context: Context, json: String) {
        val valido = try { JSONObject(json); true } catch (e: Exception) { false }
        if (!valido) return
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(KEY_JSON, json).putLong(KEY_AT, System.currentTimeMillis()).apply()
        refrescar(context)
    }

    fun refrescar(context: Context) {
        val manager = AppWidgetManager.getInstance(context) ?: return
        manager.getAppWidgetIds(ComponentName(context, AhoraWidgetProvider::class.java))
            .forEach { render(context, manager, it) }
    }

    fun render(context: Context, manager: AppWidgetManager, widgetId: Int) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val datos = try { JSONObject(prefs.getString(KEY_JSON, null) ?: "{}") } catch (e: Exception) { JSONObject() }
        val at = prefs.getLong(KEY_AT, 0L)
        val titulo = datos.optString("title").trim()
        val views = RemoteViews(context.packageName, R.layout.widget_ahora)

        if (titulo.isEmpty()) {
            views.setTextViewText(R.id.ahora_proyecto, context.getString(R.string.widget_ahora_nombre))
            views.setTextViewText(R.id.ahora_titulo, context.getString(
                if (at == 0L) R.string.widget_ahora_sin_datos else R.string.widget_ahora_sin_tareas))
            views.setViewVisibility(R.id.ahora_detalle, View.GONE)
        } else {
            val emoji = datos.optString("emoji", "🎯")
            views.setTextViewText(R.id.ahora_proyecto, "$emoji ${datos.optString("project")}".trim())
            views.setTextViewText(R.id.ahora_titulo, titulo)
            val energia = when (datos.optString("energy")) {
                "baja" -> context.getString(R.string.widget_ahora_energia_baja)
                "alta" -> context.getString(R.string.widget_ahora_energia_alta)
                else -> context.getString(R.string.widget_ahora_energia_media)
            }
            val minutos = datos.optInt("minutes", 0)
            val hora = DateFormat.getTimeFormat(context).format(Date(at))
            val detalle = when {
                System.currentTimeMillis() - at > CADUCA_MS -> context.getString(R.string.widget_ahora_antiguo, hora)
                minutos > 0 -> context.getString(R.string.widget_ahora_detalle, minutos, energia)
                else -> energia
            }
            views.setTextViewText(R.id.ahora_detalle, detalle)
            views.setViewVisibility(R.id.ahora_detalle, View.VISIBLE)
        }

        val abrir = Intent(context, MainActivity::class.java)
            .putExtra(MainActivity.EXTRA_OPEN_VIEW, "ahora")
            .setData(Uri.parse("nexus://ahora/$widgetId"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        views.setOnClickPendingIntent(R.id.ahora_root, PendingIntent.getActivity(context, widgetId, abrir,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
        manager.updateAppWidget(widgetId, views)
    }
}

/** Repinta cada 30 min (updatePeriodMillis) para que el aviso de «propuesta antigua» aparezca a tiempo. */
class AhoraWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        ids.forEach { AhoraWidget.render(context, manager, it) }
    }
}
