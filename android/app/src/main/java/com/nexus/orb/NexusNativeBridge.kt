package com.nexus.orb

import android.content.ContentValues
import android.content.Context
import android.content.res.Configuration
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.Base64
import android.webkit.MimeTypeMap
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.webkit.JavascriptInterface
import android.widget.Toast
import com.nexus.orb.notas.NotasStore
import com.nexus.orb.notas.NotasSync
import com.nexus.orb.notas.NotasWidgets
import org.json.JSONArray
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Puente web → nativo (window.NexusNative).
 * [permitido]: true solo si la página principal es la del servidor configurado. El WebView expone el puente a
 * cualquier página que cargue; si alguna vez fuera otra (o un JS inyectado en una Wi-Fi sin HTTPS), lo que toca
 * datos o archivos no hace nada.
 * [alCambiarServidor]: abre «¿Dónde está tu Nexus?» desde Ajustes de la web.
 */
class NexusNativeBridge(
    private val context: Context,
    private val permitido: () -> Boolean = { true },
    private val alCambiarServidor: () -> Unit = {},
    private val voz: VozNativa? = null,
    private val pedirNotificaciones: () -> Unit = {}
) {

    companion object {
        // Lo que exporta la web (Agenda, búsqueda, lienzo, copias). Nada ejecutable (.apk, .bat…)
        val EXTENSIONES_DESCARGA = setOf("ics", "md", "txt", "json", "csv", "png", "jpg", "jpeg", "webp", "pdf", "zip", "svg")

        /** Extensión permitida para un archivo descargado, o null. */
        fun extensionPermitida(nombre: String, mime: String): String? {
            val ext = nombre.substringAfterLast('.', "").lowercase(Locale.ROOT)
            if (ext.isNotEmpty() && nombre.contains('.')) return ext.takeIf { it in EXTENSIONES_DESCARGA }
            val porMime = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime)
                ?: when (mime) {
                    "text/markdown" -> "md"
                    "text/calendar" -> "ics"
                    else -> null
                }
            return porMime?.lowercase(Locale.ROOT)?.takeIf { it in EXTENSIONES_DESCARGA }
        }
    }

    // Los métodos @JavascriptInterface corren en un hilo del WebView: los avisos van al hilo principal
    private val main = Handler(Looper.getMainLooper())

    private fun avisar(texto: String) {
        main.post { Toast.makeText(context, texto, Toast.LENGTH_SHORT).show() }
    }

    @JavascriptInterface
    fun vibrate(durationMs: Long) {
        val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val vibratorManager = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
            vibratorManager?.defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        }

        vibrator?.let {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                it.vibrate(VibrationEffect.createOneShot(durationMs.coerceAtLeast(10), VibrationEffect.DEFAULT_AMPLITUDE))
            } else {
                @Suppress("DEPRECATION")
                it.vibrate(durationMs.coerceAtLeast(10))
            }
        }
    }

    @JavascriptInterface
    fun showToast(message: String) {
        avisar(message)
    }

    /**
     * Guarda en Descargas un archivo que la web generó en memoria (blob: o data:), porque el WebView
     * no sabe descargarlos. Lo llama MainActivity desde su DownloadListener. [base64] vacío = falló la lectura.
     */
    @JavascriptInterface
    fun saveDownload(name: String, mime: String, base64: String) {
        if (!permitido()) return
        if (base64.isBlank()) {
            avisar(context.getString(R.string.descarga_fallo))
            return
        }
        try {
            val bytes = Base64.decode(base64, Base64.DEFAULT)
            val tipo = mime.substringBefore(';').trim().ifBlank { "application/octet-stream" }
            val nombre = nombreSeguro(name, tipo) ?: run {
                avisar(context.getString(R.string.descarga_tipo_no_permitido))
                return
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val valores = ContentValues().apply {
                    put(MediaStore.MediaColumns.DISPLAY_NAME, nombre)
                    put(MediaStore.MediaColumns.MIME_TYPE, tipo)
                    put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                }
                val uri = context.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, valores)
                    ?: throw IllegalStateException("sin destino")
                context.contentResolver.openOutputStream(uri).use { out ->
                    (out ?: throw IllegalStateException("sin destino")).write(bytes)
                }
            } else {
                // Android 7-9: carpeta de descargas de la propia app (no necesita permisos)
                val dir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: context.filesDir
                File(dir, nombre).writeBytes(bytes)
            }
            avisar(context.getString(R.string.descarga_hecha, nombre))
        } catch (e: Exception) {
            avisar(context.getString(R.string.descarga_fallo))
        }
    }

    /** Nombre limpio con una extensión permitida; null si el tipo no se puede guardar. */
    private fun nombreSeguro(name: String, mime: String): String? {
        val limpio = name.filter { it.isLetterOrDigit() || it in "-_. " }.trim().trimStart('.').take(80)
        val ext = extensionPermitida(limpio, mime) ?: extensionPermitida("", mime) ?: return null
        if (limpio.isNotEmpty()) {
            val base = if (limpio.contains('.')) limpio.substringBeforeLast('.') else limpio
            if (base.isNotBlank()) return "$base.$ext"
        }
        val fecha = SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(Date())
        return "nexus-$fecha.$ext"
    }

    @JavascriptInterface
    fun isNativeApp(): Boolean = true

    // Voz: dictado y lectura con Android (ver VozNativa). La web lo usa desde js/voz-nativa.js
    @JavascriptInterface
    fun dictadoDisponible(): Boolean = permitido() && voz?.disponible() == true

    @JavascriptInterface
    fun dictarEmpezar(idioma: String, parciales: Boolean) {
        if (permitido()) voz?.empezar(idioma.take(20), parciales)
    }

    @JavascriptInterface
    fun dictarParar() {
        if (permitido()) voz?.parar()
    }

    @JavascriptInterface
    fun dictarCancelar() {
        if (permitido()) voz?.cancelar()
    }

    @JavascriptInterface
    fun hablar(texto: String, idioma: String) {
        if (permitido()) voz?.hablar(texto, idioma.take(20))
    }

    @JavascriptInterface
    fun callar() {
        voz?.callar()
    }

    // ---------------- Avisos en la app (AvisosNativos; la web en js/app/features/avisos-nativos.js) ----------------

    /** Todos los avisos de los próximos días: [{id, title, body, at, vista}]. Sustituye a los anteriores. */
    @JavascriptInterface
    fun reemplazarAvisos(json: String) {
        if (permitido()) AvisosNativos.reemplazar(context, json)
    }

    /** {"permiso": notificaciones permitidas, "exactas": alarmas a la hora exacta, "pendientes": n} */
    @JavascriptInterface
    fun estadoAvisos(): String = org.json.JSONObject()
        .put("permiso", AvisosNativos.notificacionesPermitidas(context))
        .put("exactas", AvisosNativos.exactasPermitidas(context))
        .put("pendientes", AvisosNativos.cuantos(context))
        .put("pospuestos", AvisosNativos.pospuestos(context))
        .toString()

    /** «+15 min» de algo que ya se hizo en la app o en otro dispositivo (lista JSON de ids). */
    @JavascriptInterface
    fun quitarPospuestos(idsJson: String) {
        if (!permitido()) return
        val ids = try { JSONArray(idsJson).let { a -> (0 until a.length()).map { a.optString(it) }.toSet() } } catch (e: Exception) { emptySet() }
        if (ids.isNotEmpty()) AvisosNativos.quitarPospuestos(context, ids)
    }

    /** Pide el permiso de notificaciones (Android 13+) o abre sus ajustes si se negó. */
    @JavascriptInterface
    fun pedirPermisoAvisos() {
        if (permitido()) main.post { pedirNotificaciones() }
    }

    /** Ajustes del sistema para «Alarmas y recordatorios» (avisos a la hora exacta). */
    @JavascriptInterface
    fun abrirAjustesAlarmas() {
        if (!permitido() || Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
        main.post {
            try {
                context.startActivity(android.content.Intent(android.provider.Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                    android.net.Uri.parse("package:" + context.packageName)).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (e: Exception) { avisar("Abre Ajustes → Apps → Nexus → Alarmas y recordatorios") }
        }
    }

    /** Un aviso ahora mismo, para comprobar que llegan. */
    @JavascriptInterface
    fun probarAviso() {
        if (!permitido()) return
        AvisosNativos.mostrar(context, AvisosNativos.Aviso("prueba", "🔔 Nexus", "Los avisos llegan a este teléfono.", System.currentTimeMillis(), "ahora"))
    }

    /** Ajustes → Este dispositivo → «Cambiar servidor». */
    @JavascriptInterface
    fun cambiarServidor() {
        if (permitido()) alCambiarServidor()
    }

    // ---------------- Listas de pendientes: enlace con los widgets (js/app/views/notas.js) ----------------

    /** La app web entrega sus listas cada vez que cambian; los widgets se repintan con ellas. */
    @JavascriptInterface
    fun publishNotas(json: String) {
        if (!permitido()) return
        NotasStore.setNotas(context, json)
        NotasWidgets.refreshAll(context)
    }

    /** Lo que propone la pantalla Ahora (JSON), para el widget «Ahora». */
    @JavascriptInterface
    fun publishAhora(json: String) {
        if (!permitido()) return
        com.nexus.orb.notas.AhoraWidget.guardar(context, json)
    }

    /** Módulo Hábitos para su widget: {"activo": bool, "habits": [documentos]}. */
    @JavascriptInterface
    fun publishHabitos(json: String) {
        if (!permitido()) return
        com.nexus.orb.notas.ModulosStore.publicarHabitos(context, json)
        com.nexus.orb.notas.ModulosWidgets.refrescarHabitos(context)
    }

    /** Módulo Agenda para el widget «Lo próximo»: {"activo": bool, "events": [próximos eventos]}. */
    @JavascriptInterface
    fun publishAgenda(json: String) {
        if (!permitido()) return
        com.nexus.orb.notas.ModulosStore.publicarAgenda(context, json)
        com.nexus.orb.notas.ModulosWidgets.refrescarAgenda(context)
    }

    /** Dirección de la API y sesión, para que el widget pueda sincronizar con la app cerrada. Vacío = sin sesión. */
    @JavascriptInterface
    fun setSession(apiBase: String, token: String) {
        if (!permitido()) return
        val changed = NotasStore.token(context) != token.trim() || NotasStore.apiBase(context) != apiBase.trim().trimEnd('/')
        // Sin sesión (o con otra cuenta) no se queda ningún aviso de la anterior
        if (changed) AvisosNativos.borrarTodo(context)
        NotasStore.setSession(context, apiBase, token)
        if (changed && token.isNotBlank()) NotasSync.enqueue(context)
    }

    /** Lo marcado o añadido en el widget que aún no llegó al servidor (JSON). */
    @JavascriptInterface
    fun getWidgetOps(): String = if (permitido()) NotasStore.opsJson(context) else "[]"

    /** La app web confirma qué operaciones ya aplicó (lista JSON de opId). */
    @JavascriptInterface
    fun ackWidgetOps(opIdsJson: String) {
        if (!permitido()) return
        val ids = try {
            JSONArray(opIdsJson).let { array -> (0 until array.length()).map { array.optString(it) } }
        } catch (e: Exception) {
            emptyList()
        }
        NotasStore.removeOps(context, ids)
    }

    @JavascriptInterface
    fun getNativeVersion(): String = BuildConfig.VERSION_NAME

    @JavascriptInterface
    fun isTablet(): Boolean {
        return context.resources.configuration.smallestScreenWidthDp >= 600
    }

    @JavascriptInterface
    fun getFormFactor(): String {
        val sw = context.resources.configuration.smallestScreenWidthDp
        val landscape = context.resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
        return when {
            sw >= 600 -> "tablet"
            landscape && sw >= 480 -> "tablet"
            else -> "phone"
        }
    }
}
