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

class NexusNativeBridge(private val context: Context) {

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
        if (base64.isBlank()) {
            avisar(context.getString(R.string.descarga_fallo))
            return
        }
        try {
            val bytes = Base64.decode(base64, Base64.DEFAULT)
            val tipo = mime.substringBefore(';').trim().ifBlank { "application/octet-stream" }
            val nombre = nombreSeguro(name, tipo)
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

    private fun nombreSeguro(name: String, mime: String): String {
        val limpio = name.filter { it.isLetterOrDigit() || it in "-_. " }.trim().trimStart('.').take(80)
        if (limpio.isNotEmpty()) return limpio
        val ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime)
            ?: when (mime) {
                "text/markdown" -> "md"
                "text/calendar" -> "ics"
                else -> "bin"
            }
        val fecha = SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(Date())
        return "nexus-$fecha.$ext"
    }

    @JavascriptInterface
    fun isNativeApp(): Boolean = true

    // ---------------- Listas de pendientes: enlace con los widgets (js/app/views/notas.js) ----------------

    /** La app web entrega sus listas cada vez que cambian; los widgets se repintan con ellas. */
    @JavascriptInterface
    fun publishNotas(json: String) {
        NotasStore.setNotas(context, json)
        NotasWidgets.refreshAll(context)
    }

    /** Lo que propone la pantalla Ahora (JSON), para el widget «Ahora». */
    @JavascriptInterface
    fun publishAhora(json: String) {
        com.nexus.orb.notas.AhoraWidget.guardar(context, json)
    }

    /** Módulo Hábitos para su widget: {"activo": bool, "habits": [documentos]}. */
    @JavascriptInterface
    fun publishHabitos(json: String) {
        com.nexus.orb.notas.ModulosStore.publicarHabitos(context, json)
        com.nexus.orb.notas.ModulosWidgets.refrescarHabitos(context)
    }

    /** Módulo Agenda para el widget «Lo próximo»: {"activo": bool, "events": [próximos eventos]}. */
    @JavascriptInterface
    fun publishAgenda(json: String) {
        com.nexus.orb.notas.ModulosStore.publicarAgenda(context, json)
        com.nexus.orb.notas.ModulosWidgets.refrescarAgenda(context)
    }

    /** Dirección de la API y sesión, para que el widget pueda sincronizar con la app cerrada. Vacío = sin sesión. */
    @JavascriptInterface
    fun setSession(apiBase: String, token: String) {
        val changed = NotasStore.token(context) != token.trim() || NotasStore.apiBase(context) != apiBase.trim().trimEnd('/')
        NotasStore.setSession(context, apiBase, token)
        if (changed && token.isNotBlank()) NotasSync.enqueue(context)
    }

    /** Lo marcado o añadido en el widget que aún no llegó al servidor (JSON). */
    @JavascriptInterface
    fun getWidgetOps(): String = NotasStore.opsJson(context)

    /** La app web confirma qué operaciones ya aplicó (lista JSON de opId). */
    @JavascriptInterface
    fun ackWidgetOps(opIdsJson: String) {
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
