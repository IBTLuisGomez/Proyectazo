package com.nexus.orb

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.webkit.WebView
import org.json.JSONObject
import java.util.Locale

/**
 * Dictado y lectura en voz alta con las piezas de Android.
 *
 * El WebView de Android no trae el reconocimiento de voz de Chrome (webkitSpeechRecognition no funciona dentro de
 * una app) y su lectura en voz alta depende del dispositivo. Por eso el orbe, el micrófono de Soltar y los botones
 * 🎙️ y 🔈 de Nexus no hacían nada en el móvil. La web (js/voz-nativa.js) usa esta clase a través de NexusNative
 * con la misma forma que la API del navegador.
 *
 * Eventos hacia la página: window.__nexusVoz(tipo, texto) con tipo «inicio», «parcial», «final», «error» o «fin».
 * [pedirMicrofono] pide el permiso RECORD_AUDIO y llama a su argumento con true si se concedió.
 */
class VozNativa(
    private val context: Context,
    private val webView: WebView,
    private val tienePermiso: () -> Boolean,
    private val pedirMicrofono: ((Boolean) -> Unit) -> Unit
) {
    private val main = Handler(Looper.getMainLooper())
    private var reconocedor: SpeechRecognizer? = null
    private var tts: TextToSpeech? = null
    private var ttsListo = false
    private var pendienteDeLeer: Pair<String, String>? = null

    fun disponible(): Boolean = SpeechRecognizer.isRecognitionAvailable(context)

    fun empezar(idioma: String, parciales: Boolean) {
        main.post {
            if (!disponible()) {
                emitir("error", "service-not-allowed")
                emitir("fin", "")
                return@post
            }
            if (tienePermiso()) escuchar(idioma, parciales)
            else pedirMicrofono { concedido ->
                if (concedido) escuchar(idioma, parciales)
                else {
                    emitir("error", "not-allowed")
                    emitir("fin", "")
                }
            }
        }
    }

    fun parar() {
        main.post { reconocedor?.stopListening() }
    }

    fun cancelar() {
        main.post {
            reconocedor?.cancel()
            emitir("fin", "")
        }
    }

    private fun escuchar(idioma: String, parciales: Boolean) {
        val rec = reconocedor ?: SpeechRecognizer.createSpeechRecognizer(context).also { reconocedor = it }
        rec.cancel()
        rec.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) = emitir("inicio", "")
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onEvent(eventType: Int, params: Bundle?) {}

            override fun onPartialResults(partialResults: Bundle?) {
                val texto = primero(partialResults)
                if (texto.isNotBlank()) emitir("parcial", texto)
            }

            override fun onResults(results: Bundle?) {
                val texto = primero(results)
                if (texto.isNotBlank()) emitir("final", texto)
                emitir("fin", "")
            }

            override fun onError(error: Int) {
                emitir("error", codigoError(error))
                emitir("fin", "")
            }
        })
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, idioma.ifBlank { Locale.getDefault().toLanguageTag() })
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, parciales)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.packageName)
        }
        try {
            rec.startListening(intent)
        } catch (e: Exception) {
            emitir("error", "audio-capture")
            emitir("fin", "")
        }
    }

    // ---------- Lectura en voz alta ----------

    fun hablar(texto: String, idioma: String) {
        main.post {
            val motor = tts
            if (motor == null) {
                pendienteDeLeer = texto to idioma
                tts = TextToSpeech(context) { estado ->
                    ttsListo = estado == TextToSpeech.SUCCESS
                    val p = pendienteDeLeer
                    pendienteDeLeer = null
                    if (ttsListo && p != null) leer(p.first, p.second)
                }
            } else if (ttsListo) {
                leer(texto, idioma)
            } else {
                pendienteDeLeer = texto to idioma
            }
        }
    }

    fun callar() {
        main.post {
            pendienteDeLeer = null
            tts?.stop()
        }
    }

    private fun leer(texto: String, idioma: String) {
        val motor = tts ?: return
        val locale = if (idioma.isBlank()) Locale.getDefault() else Locale.forLanguageTag(idioma)
        if (motor.isLanguageAvailable(locale) >= TextToSpeech.LANG_AVAILABLE) motor.setLanguage(locale)
        motor.speak(texto.take(1200), TextToSpeech.QUEUE_FLUSH, null, "nexus")
    }

    fun destruir() {
        main.post {
            reconocedor?.destroy()
            reconocedor = null
            tts?.shutdown()
            tts = null
        }
    }

    private fun emitir(tipo: String, texto: String) {
        val js = "window.__nexusVoz&&window.__nexusVoz(${JSONObject.quote(tipo)},${JSONObject.quote(texto)})"
        main.post { webView.evaluateJavascript(js, null) }
    }

    private fun primero(bundle: Bundle?): String =
        bundle?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()

    // Los mismos nombres que la API del navegador, para que la web los trate igual
    private fun codigoError(error: Int): String = when (error) {
        SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "no-speech"
        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "not-allowed"
        SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT, SpeechRecognizer.ERROR_SERVER -> "network"
        SpeechRecognizer.ERROR_AUDIO -> "audio-capture"
        SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "busy"
        SpeechRecognizer.ERROR_CLIENT -> "aborted"
        else -> "error-$error"
    }
}
