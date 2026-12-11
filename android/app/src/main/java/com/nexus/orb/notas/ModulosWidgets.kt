package com.nexus.orb.notas

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Paint
import android.net.Uri
import android.os.Build
import android.text.format.DateFormat
import android.view.View
import android.widget.RemoteViews
import android.widget.RemoteViewsService
import com.nexus.orb.MainActivity
import com.nexus.orb.R
import java.util.Date

/** Widgets de los módulos opcionales: «Hábitos de hoy» y «Lo próximo» (Agenda). */
object ModulosWidgets {
    const val ACTION_HABITO = "com.nexus.orb.notas.HABITO"
    const val ACTION_AGENDA_TICK = "com.nexus.orb.notas.AGENDA_TICK"
    const val EXTRA_HABITO_ID = "habito_id"
    const val EXTRA_DONE = "done"

    private const val MIN = 60_000L
    private const val MARGEN_MIN = 10L // como AgendaCore: minutos para prepararse antes de un evento

    private val immutable = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    private val mutable = PendingIntent.FLAG_UPDATE_CURRENT or
        (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0)

    private fun ids(context: Context, clase: Class<*>): IntArray {
        val manager = AppWidgetManager.getInstance(context) ?: return IntArray(0)
        return manager.getAppWidgetIds(ComponentName(context, clase))
    }

    fun hayAlguno(context: Context): Boolean =
        ids(context, HabitosWidgetProvider::class.java).isNotEmpty() || ids(context, AgendaWidgetProvider::class.java).isNotEmpty()

    fun refrescarTodo(context: Context) {
        refrescarHabitos(context)
        refrescarAgenda(context)
    }

    // Solo vistas fijas de la app: nada que venga de fuera llega al JavaScript (ver MainActivity)
    private fun abrir(context: Context, widgetId: Int, vista: String): PendingIntent {
        val intent = Intent(context, MainActivity::class.java)
            .putExtra(MainActivity.EXTRA_OPEN_VIEW, vista)
            .setData(Uri.parse("nexus://$vista/$widgetId"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        return PendingIntent.getActivity(context, widgetId, intent, immutable)
    }

    // ---------------- Hábitos de hoy ----------------

    fun refrescarHabitos(context: Context) {
        val manager = AppWidgetManager.getInstance(context) ?: return
        val ids = ids(context, HabitosWidgetProvider::class.java)
        ids.forEach { renderHabitos(context, manager, it) }
        if (ids.isNotEmpty()) manager.notifyAppWidgetViewDataChanged(ids, R.id.habitos_list)
    }

    fun renderHabitos(context: Context, manager: AppWidgetManager, widgetId: Int) {
        val views = RemoteViews(context.packageName, R.layout.widget_habitos)
        val activo = ModulosStore.habitosActivo(context)
        val habitos = if (activo) ModulosStore.habitosDeHoy(context) else emptyList()
        // Se cuenta lo hecho, nunca lo que falta (principio del módulo)
        val hechos = habitos.count { it.hechoHoy }
        views.setTextViewText(R.id.habitos_count, when {
            !activo || habitos.isEmpty() -> ""
            hechos == 0 -> context.getString(R.string.widget_habitos_empieza)
            hechos == habitos.size -> context.getString(R.string.widget_habitos_todo)
            else -> context.resources.getQuantityString(R.plurals.widget_habitos_hechos, hechos, hechos)
        })
        views.setTextViewText(R.id.habitos_empty, context.getString(when {
            !activo -> R.string.widget_habitos_apagado
            !ModulosStore.hayHabitos(context) -> R.string.widget_habitos_sin_datos
            else -> R.string.widget_habitos_vacio
        }))

        val adapter = Intent(context, HabitosWidgetService::class.java)
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId)
        adapter.data = Uri.parse(adapter.toUri(Intent.URI_INTENT_SCHEME))
        views.setRemoteAdapter(R.id.habitos_list, adapter)
        views.setEmptyView(R.id.habitos_list, R.id.habitos_empty)

        val marcar = Intent(context, HabitosWidgetProvider::class.java).setAction(ACTION_HABITO)
        views.setPendingIntentTemplate(R.id.habitos_list, PendingIntent.getBroadcast(context, widgetId, marcar, mutable))
        views.setOnClickPendingIntent(R.id.habitos_header, abrir(context, widgetId, MainActivity.VISTA_HABITOS))
        views.setOnClickPendingIntent(R.id.habitos_empty, abrir(context, widgetId, MainActivity.VISTA_HABITOS))
        manager.updateAppWidget(widgetId, views)
    }

    /** En la pantalla de inicio lo ve cualquiera: lo discreto (p. ej. medicación) no enseña el nombre. */
    fun textoHabito(context: Context, h: Habito): String = when {
        h.discreto && h.med -> context.getString(R.string.widget_habitos_med_discreta)
        h.discreto -> context.getString(R.string.widget_habitos_discreto)
        else -> "${h.emoji} ${h.nombre}"
    }

    // ---------------- Lo próximo (Agenda) ----------------

    fun refrescarAgenda(context: Context) {
        val manager = AppWidgetManager.getInstance(context) ?: return
        val ids = ids(context, AgendaWidgetProvider::class.java)
        if (ids.isEmpty()) return
        val siguiente = ids.minOf { renderAgenda(context, manager, it) }
        programarAgenda(context, siguiente)
    }

    /** Pinta el widget y devuelve cuándo conviene volver a pintarlo. */
    fun renderAgenda(context: Context, manager: AppWidgetManager, widgetId: Int): Long {
        val ahora = System.currentTimeMillis()
        val views = RemoteViews(context.packageName, R.layout.widget_agenda)
        views.setOnClickPendingIntent(R.id.agenda_root, abrir(context, widgetId, MainActivity.VISTA_AGENDA))
        var proximo = ahora + 30 * MIN

        fun pintar(etiqueta: String, titulo: String, detalle: String?, luego: String?) {
            views.setTextViewText(R.id.agenda_etiqueta, etiqueta)
            views.setTextViewText(R.id.agenda_titulo, titulo)
            views.setTextViewText(R.id.agenda_detalle, detalle ?: "")
            views.setViewVisibility(R.id.agenda_detalle, if (detalle.isNullOrBlank()) View.GONE else View.VISIBLE)
            views.setTextViewText(R.id.agenda_luego, luego ?: "")
            views.setViewVisibility(R.id.agenda_luego, if (luego.isNullOrBlank()) View.GONE else View.VISIBLE)
        }

        val etiqueta = context.getString(R.string.widget_agenda_etiqueta)
        if (!ModulosStore.agendaActivo(context)) {
            pintar(etiqueta, context.getString(R.string.widget_agenda_apagado), null, null)
        } else if (!ModulosStore.hayAgenda(context)) {
            pintar(etiqueta, context.getString(R.string.widget_agenda_sin_datos), null, null)
        } else {
            val eventos = ModulosStore.eventosPendientes(context, ahora)
            val conHora = eventos.filter { !it.todoElDia && !it.libre }
            val enCurso = conHora.firstOrNull { it.inicio <= ahora }
            val siguiente = conHora.firstOrNull { it.inicio > ahora }
            val hoyTodoElDia = eventos.firstOrNull { it.todoElDia && it.inicio <= ahora }

            when {
                enCurso != null -> {
                    val despues = siguiente?.let { context.getString(R.string.widget_agenda_despues, hora(context, it.inicio), it.titulo) }
                    pintar(context.getString(R.string.widget_agenda_ahora), enCurso.titulo,
                        context.getString(R.string.widget_agenda_hasta, hora(context, enCurso.fin)), despues)
                    proximo = minOf(proximo, enCurso.fin)
                }
                siguiente != null -> {
                    val faltan = ((siguiente.inicio - ahora) / MIN).coerceAtLeast(0)
                    val dias = ModulosStore.diasHasta(siguiente.inicio)
                    val cuando = when {
                        dias == 0L && faltan < 60 -> context.getString(R.string.widget_agenda_en_min, faltan, hora(context, siguiente.inicio))
                        dias == 0L -> context.getString(R.string.widget_agenda_a_las, hora(context, siguiente.inicio), duracion(context, faltan))
                        dias == 1L -> context.getString(R.string.widget_agenda_manana, hora(context, siguiente.inicio))
                        else -> "${DateFormat.format("EEE d", Date(siguiente.inicio))} · ${hora(context, siguiente.inicio)}"
                    }
                    val lugar = siguiente.lugar.takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""
                    // Hoy y a menos de una hora: cuánto queda de verdad para lo tuyo, contando el margen para prepararse
                    val util = if (dias == 0L && faltan in (MARGEN_MIN + 1)..120L) {
                        context.getString(R.string.widget_agenda_util, faltan - MARGEN_MIN)
                    } else hoyTodoElDia?.let { context.getString(R.string.widget_agenda_todo_el_dia, it.titulo) }
                    pintar(etiqueta, siguiente.titulo, cuando + lugar, util)
                    // Cerca de la hora, repintar a menudo para que «en N min» no mienta
                    proximo = when {
                        faltan <= 90 -> minOf(siguiente.inicio, ahora + 5 * MIN)
                        else -> minOf(proximo, siguiente.inicio - 90 * MIN)
                    }
                }
                hoyTodoElDia != null ->
                    pintar(etiqueta, hoyTodoElDia.titulo, context.getString(R.string.widget_agenda_hoy_todo), null)
                else -> pintar(etiqueta, context.getString(R.string.widget_agenda_libre), null, null)
            }
        }
        manager.updateAppWidget(widgetId, views)
        return proximo.coerceAtLeast(ahora + MIN)
    }

    private fun hora(context: Context, ms: Long): String = DateFormat.getTimeFormat(context).format(Date(ms))

    private fun duracion(context: Context, minutos: Long): String =
        if (minutos < 60) context.getString(R.string.widget_agenda_min, minutos)
        else if (minutos % 60 == 0L) context.getString(R.string.widget_agenda_h, minutos / 60)
        else context.getString(R.string.widget_agenda_h_min, minutos / 60, minutos % 60)

    /** Alarma inexacta y sin despertar el móvil: si la pantalla está apagada, espera a que se encienda. */
    private fun programarAgenda(context: Context, cuando: Long) {
        val alarmas = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        val intent = Intent(context, AgendaWidgetProvider::class.java).setAction(ACTION_AGENDA_TICK)
        val pi = PendingIntent.getBroadcast(context, 0, intent, immutable)
        alarmas.set(AlarmManager.RTC, cuando, pi)
    }

    fun cancelarAgenda(context: Context) {
        val alarmas = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        val intent = Intent(context, AgendaWidgetProvider::class.java).setAction(ACTION_AGENDA_TICK)
        alarmas.cancel(PendingIntent.getBroadcast(context, 0, intent, immutable))
    }
}

/** Widget «Hábitos de hoy»: lo que toca hoy, con casilla; se marca sin abrir la app. */
class HabitosWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        // Cada 30 min: al cambiar de día aparece lo de mañana; de paso se traen cambios de otros dispositivos
        ids.forEach { ModulosWidgets.renderHabitos(context, manager, it) }
        manager.notifyAppWidgetViewDataChanged(ids, R.id.habitos_list)
        NotasSync.enqueue(context, goAsync())
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ModulosWidgets.ACTION_HABITO) {
            super.onReceive(context, intent)
            return
        }
        val id = intent.getStringExtra(ModulosWidgets.EXTRA_HABITO_ID)
        if (id.isNullOrBlank()) return
        ModulosStore.marcarHoy(context, id, intent.getBooleanExtra(ModulosWidgets.EXTRA_DONE, true))
        ModulosWidgets.refrescarHabitos(context)
        NotasSync.enqueue(context, goAsync())
    }
}

/** Widget «Lo próximo»: el evento en curso o el siguiente, con cuánto falta. Tocarlo abre la Agenda. */
class AgendaWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        ModulosWidgets.refrescarAgenda(context)
        NotasSync.enqueue(context, goAsync())
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == ModulosWidgets.ACTION_AGENDA_TICK) {
            ModulosWidgets.refrescarAgenda(context)
            return
        }
        super.onReceive(context, intent)
    }

    override fun onDisabled(context: Context) {
        ModulosWidgets.cancelarAgenda(context)
    }
}

/** Filas del widget de hábitos. */
class HabitosWidgetService : RemoteViewsService() {
    override fun onGetViewFactory(intent: Intent): RemoteViewsFactory = Factory(applicationContext)

    private class Factory(private val context: Context) : RemoteViewsFactory {
        private var filas: List<Habito> = emptyList()

        override fun onCreate() {}

        override fun onDataSetChanged() {
            filas = if (ModulosStore.habitosActivo(context)) ModulosStore.habitosDeHoy(context) else emptyList()
        }

        override fun onDestroy() {
            filas = emptyList()
        }

        override fun getCount(): Int = filas.size

        override fun getViewAt(position: Int): RemoteViews {
            val h = filas.getOrNull(position) ?: return RemoteViews(context.packageName, R.layout.widget_habitos_item)
            // Dos plantillas (pendiente / hecho) para que los colores sigan el tema claro u oscuro del móvil
            val views = RemoteViews(context.packageName,
                if (h.hechoHoy) R.layout.widget_habitos_item_hecho else R.layout.widget_habitos_item)
            views.setTextViewText(R.id.habito_texto, ModulosWidgets.textoHabito(context, h))
            views.setImageViewResource(R.id.habito_check, if (h.hechoHoy) R.drawable.ic_widget_check_on else R.drawable.ic_widget_check_off)
            views.setInt(R.id.habito_texto, "setPaintFlags",
                Paint.ANTI_ALIAS_FLAG or (if (h.hechoHoy) Paint.STRIKE_THRU_TEXT_FLAG else 0))
            if (h.racha > 1) {
                val unidad = context.resources.getQuantityString(
                    if (h.porSemana) R.plurals.widget_habitos_semanas else R.plurals.widget_habitos_dias, h.racha, h.racha)
                views.setTextViewText(R.id.habito_racha, "🔥 $unidad")
                views.setViewVisibility(R.id.habito_racha, View.VISIBLE)
            } else {
                views.setViewVisibility(R.id.habito_racha, View.GONE)
            }
            views.setContentDescription(R.id.habito_check,
                context.getString(if (h.hechoHoy) R.string.widget_desmarcar else R.string.widget_marcar))
            views.setOnClickFillInIntent(R.id.habito_root, Intent()
                .putExtra(ModulosWidgets.EXTRA_HABITO_ID, h.id)
                .putExtra(ModulosWidgets.EXTRA_DONE, !h.hechoHoy))
            return views
        }

        override fun getLoadingView(): RemoteViews? = null

        override fun getViewTypeCount(): Int = 2

        override fun getItemId(position: Int): Long = filas.getOrNull(position)?.id?.hashCode()?.toLong() ?: position.toLong()

        override fun hasStableIds(): Boolean = true
    }
}
