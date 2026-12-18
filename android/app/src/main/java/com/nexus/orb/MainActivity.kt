package com.nexus.orb

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.view.View
import android.webkit.PermissionRequest
import android.webkit.SslErrorHandler
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.URLUtil
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.nexus.orb.notas.NotasStore

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var progressBar: ProgressBar

    private val PREFS_NAME = "NexusOrbPrefs"
    private val KEY_SERVER_URL = "server_url"

    // Lista que pidió abrir un widget; se abre cuando la página termina de cargar
    private var pendingNotaId: String? = null
    private var pageReady = false

    // Micrófono: se pide la primera vez que la página lo necesita (orbe para hablar), no al abrir la app
    private var pendingPermissionRequest: PermissionRequest? = null
    // Dictado nativo (VozNativa) esperando el permiso
    private var trasPermisoMicrofono: ((Boolean) -> Unit)? = null
    // Avisos (AvisosNativos): al responder, la web vuelve a mirar el estado
    private val pedirNotificacionesLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        if (pageReady) webView.evaluateJavascript("if(typeof app!=='undefined'&&app&&app.revisarEstadoPush)app.revisarEstadoPush();", null)
    }

    private fun pedirPermisoNotificaciones() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED &&
            !getSharedPreferences("nexus_avisos", MODE_PRIVATE).getBoolean("permiso_pedido", false)) {
            // Android solo deja preguntar un par de veces; después, a los ajustes de la app
            getSharedPreferences("nexus_avisos", MODE_PRIVATE).edit().putBoolean("permiso_pedido", true).apply()
            pedirNotificacionesLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            return
        }
        if (!AvisosNativos.notificacionesPermitidas(this)) {
            try {
                startActivity(Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, packageName))
            } catch (e: Exception) { /* sin pantalla de ajustes */ }
        }
    }

    private val pedirMicrofono = registerForActivityResult(ActivityResultContracts.RequestPermission()) { concedido ->
        val request = pendingPermissionRequest
        pendingPermissionRequest = null
        if (concedido) request?.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) else request?.deny()
        val nativo = trasPermisoMicrofono
        trasPermisoMicrofono = null
        nativo?.invoke(concedido)
    }
    private var voz: VozNativa? = null

    // Elegir archivos desde la página (importar .ics en Agenda, imágenes al lienzo…)
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private val elegirArchivos = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        fileCallback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data))
        fileCallback = null
    }

    // Un solo diálogo de conexión a la vez
    private var serverDialog: AlertDialog? = null

    // La página principal es la del servidor configurado: el puente solo atiende entonces (ver NexusNativeBridge)
    @Volatile
    private var paginaPropia = false

    companion object {
        const val EXTRA_OPEN_NOTAS = "open_notas"
        const val EXTRA_OPEN_NOTA_ID = "open_nota_id"
        const val EXTRA_OPEN_VIEW = "open_view"
        const val VISTA_AHORA = "ahora"
        const val VISTA_HABITOS = "mod-habitos"
        const val VISTA_AGENDA = "mod-agenda"

        // Solo estas vistas fijas pueden abrirse desde un widget o un aviso: nada más del intent llega al JavaScript
        private val VISTAS_WIDGET = setOf(VISTA_AHORA, VISTA_HABITOS, VISTA_AGENDA) + AvisosNativos.VISTAS

        fun vistaDeWidget(intent: Intent?): String? = intent?.getStringExtra(EXTRA_OPEN_VIEW)?.takeIf { it in VISTAS_WIDGET }

        /**
         * Normaliza lo que escribe el usuario: «192.168.1.20:8000» → «http://192.168.1.20:8000».
         * Devuelve null si no hay un servidor reconocible.
         */
        fun normalizarServidor(texto: String): String? {
            var url = texto.trim().trimEnd('/')
            if (url.isEmpty()) return null
            val conEsquema = Regex("^[a-zA-Z][a-zA-Z0-9+.-]*://").containsMatchIn(url)
            val esHttp = url.startsWith("http://", ignoreCase = true) || url.startsWith("https://", ignoreCase = true)
            if (conEsquema && !esHttp) return null // ftp://, file://, content://…
            if (!esHttp) {
                url = "http://$url"
            }
            val uri = Uri.parse(url)
            if (uri.host.isNullOrBlank()) return null
            return url
        }
    }

    /** Servidor guardado, o vacío si aún no se ha configurado (ya no hay una IP de fábrica). */
    private fun getServerUrl(): String =
        getSharedPreferences(PREFS_NAME, MODE_PRIVATE).getString(KEY_SERVER_URL, "") ?: ""

    private fun setServerUrl(newUrl: String) {
        getSharedPreferences(PREFS_NAME, MODE_PRIVATE).edit().putString(KEY_SERVER_URL, newUrl).apply()
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        Margenes.aplicar(this, findViewById(R.id.main_root))

        webView = findViewById(R.id.webView)
        progressBar = findViewById(R.id.progressBar)

        setupWebView()
        setupBackNavigation()

        val url = getServerUrl()
        if (url.isBlank()) {
            // Primer arranque: preguntar dónde está el servidor en vez de probar una IP que no es la suya
            showServerConfigDialog(null)
            return
        }
        cargarConIntent(url)
    }

    private fun cargarConIntent(url: String) {
        if (intent?.getBooleanExtra(EXTRA_OPEN_NOTAS, false) == true) {
            pendingNotaId = safeId(intent.getStringExtra(EXTRA_OPEN_NOTA_ID))
            webView.loadUrl(if (url.contains("#")) url else "$url#notas")
        } else if (vistaDeWidget(intent) != null) {
            webView.loadUrl(if (url.contains("#")) url else "$url#${vistaDeWidget(intent)}")
        } else {
            webView.loadUrl(url)
        }
    }

    // La app ya estaba abierta y se toca un widget
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val vista = vistaDeWidget(intent)
        if (vista != null) {
            // Solo vistas de la lista fija (VISTAS_WIDGET): nada más del intent llega al JavaScript
            if (pageReady) webView.evaluateJavascript("if(typeof app!=='undefined'&&app&&app.navigate)app.navigate('$vista');", null)
            return
        }
        if (!intent.getBooleanExtra(EXTRA_OPEN_NOTAS, false)) return
        pendingNotaId = safeId(intent.getStringExtra(EXTRA_OPEN_NOTA_ID))
        if (pageReady) openNotasInPage()
    }

    override fun onResume() {
        super.onResume()
        // Recoger lo marcado o añadido en los widgets mientras la app estaba en segundo plano
        if (pageReady) {
            webView.evaluateJavascript("if(typeof app!=='undefined'&&app&&app.recogerCambiosDelWidget)app.recogerCambiosDelWidget();", null)
            // Al volver (p. ej. de dar permiso de alarmas), el estado de los avisos al día
            webView.evaluateJavascript("if(typeof app!=='undefined'&&app&&app.revisarEstadoPush)app.revisarEstadoPush();", null)
        }
    }

    // El id viaja dentro de un fragmento de JavaScript: solo los caracteres que generan la web y el widget
    private fun safeId(id: String?): String = (id ?: "").filter { it.isLetterOrDigit() || it == '-' || it == '_' }

    // La variable global de la web (app) se declara con let: existe, pero no como window.app
    private fun openNotasInPage() {
        val id = pendingNotaId ?: return
        pendingNotaId = null
        webView.evaluateJavascript("if(typeof app!=='undefined'&&app&&app.abrirDesdeWidget)app.abrirDesdeWidget('$id');", null)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView() {
        val settings: WebSettings = webView.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        // La web reconoce la app instalada (oculta "Instalar app") por este sufijo
        settings.userAgentString = settings.userAgentString + " HiveBrainApp"
        settings.mediaPlaybackRequiresUserGesture = false
        // Seguridad: sin acceso a archivos del teléfono desde la página
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        settings.useWideViewPort = true
        settings.loadWithOverviewMode = false
        settings.setSupportZoom(false)
        settings.builtInZoomControls = false
        settings.displayZoomControls = false
        // Respeta el tamaño de letra del sistema (vista cansada, dislexia), con tope para no romper las vistas
        settings.textZoom = (resources.configuration.fontScale * 100).toInt().coerceIn(85, 130)
        settings.cacheMode = WebSettings.LOAD_DEFAULT
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            settings.safeBrowsingEnabled = true
        }
        webView.setInitialScale(0)

        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null)

        // Native JavaScript bridge
        val vozNativa = VozNativa(this, webView, tienePermiso = { hasAudioPermission() }, pedirMicrofono = { alTerminar ->
            trasPermisoMicrofono?.invoke(false)
            trasPermisoMicrofono = alTerminar
            pedirMicrofono.launch(Manifest.permission.RECORD_AUDIO)
        })
        voz = vozNativa
        webView.addJavascriptInterface(
            NexusNativeBridge(this, permitido = { paginaPropia }, alCambiarServidor = {
                runOnUiThread { showServerConfigDialog(getServerUrl(), DialogoServidor.CAMBIAR) }
            }, voz = vozNativa, pedirNotificaciones = { pedirPermisoNotificaciones() }),
            "NexusNative"
        )

        // Descargas: las exportaciones de la web son blob: o data:, que el WebView no sabe guardar.
        // Se leen en la página y se pasan al puente (NexusNative.saveDownload); un enlace http(s) va al navegador.
        webView.setDownloadListener { url, _, contentDisposition, mimetype, _ ->
            val esLocal = url.startsWith("blob:") || url.startsWith("data:")
            if (esLocal) {
                // El nombre: el que pidió la web con <a download> (lo anota injectFormFactor) o el de la cabecera
                val porCabecera = if (contentDisposition.isNullOrBlank()) "" else URLUtil.guessFileName(url, contentDisposition, mimetype)
                val js = "(function(u,m,c){var d=window.__nexusDescarga;var n=(d&&d.h===u&&d.n)||c;" +
                    "fetch(u).then(function(r){return r.blob();}).then(function(b){" +
                    "var f=new FileReader();f.onloadend=function(){var s=String(f.result||'');" +
                    "NexusNative.saveDownload(n,b.type||m,s.substring(s.indexOf(',')+1));};f.readAsDataURL(b);" +
                    "}).catch(function(){NexusNative.saveDownload('','','');});})(" +
                    jsString(url) + "," + jsString(mimetype ?: "") + "," + jsString(porCabecera) + ");"
                webView.evaluateJavascript(js, null)
            } else {
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                } catch (e: Exception) {
                    // sin app para abrirlo
                }
            }
        }

        webView.webViewClient = object : WebViewClient() {
            // Solo el servidor configurado se abre dentro de la app (y ve el puente NexusNative);
            // cualquier otro enlace va al navegador del teléfono.
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val destino = request?.url ?: return true
                if (esMiServidor(destino)) return false
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, destino))
                } catch (e: Exception) {
                    // sin app para abrirlo: se ignora
                }
                return true
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                progressBar.visibility = View.VISIBLE
                pageReady = false
                paginaPropia = url != null && esMiServidor(Uri.parse(url))
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                progressBar.visibility = View.GONE
                injectFormFactor()
                pageReady = true
                openNotasInPage()
            }

            // Solo cuando falla la página principal: un icono o una imagen rota no debe abrir el diálogo
            override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
                if (request?.isForMainFrame != true) return
                showServerConfigDialog(getServerUrl(), DialogoServidor.SIN_CONEXION)
            }

            // Servidor caído detrás del proxy (Caddy/nginx responde 502-504): mismo aviso que sin conexión
            override fun onReceivedHttpError(view: WebView?, request: WebResourceRequest?, errorResponse: WebResourceResponse?) {
                if (request?.isForMainFrame != true) return
                if ((errorResponse?.statusCode ?: 0) in 502..504) showServerConfigDialog(getServerUrl(), DialogoServidor.SIN_CONEXION)
            }

            // Certificado que el móvil no conoce (p. ej. el HTTPS de casa sin instalar su certificado raíz).
            // Nunca se acepta: se explica qué pasa en vez de decir «comprueba la Wi-Fi».
            @SuppressLint("WebViewClientOnReceivedSslError")
            override fun onReceivedSslError(view: WebView?, handler: SslErrorHandler?, error: SslError?) {
                handler?.cancel()
                val url = error?.url ?: return
                if (esMiServidor(Uri.parse(url))) showServerConfigDialog(getServerUrl(), DialogoServidor.CERTIFICADO)
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                if (newProgress < 100) {
                    progressBar.visibility = View.VISIBLE
                    progressBar.progress = newProgress
                } else {
                    progressBar.visibility = View.GONE
                }
            }

            override fun onPermissionRequest(request: PermissionRequest?) {
                val req = request ?: return
                if (!req.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) {
                    req.deny()
                    return
                }
                if (hasAudioPermission()) {
                    req.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                } else {
                    pendingPermissionRequest?.deny()
                    pendingPermissionRequest = req
                    pedirMicrofono.launch(Manifest.permission.RECORD_AUDIO)
                }
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = filePathCallback
                return try {
                    val intent = fileChooserParams?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).setType("*/*")
                    elegirArchivos.launch(intent)
                    true
                } catch (e: Exception) {
                    fileCallback = null
                    false
                }
            }
        }
    }

    // Texto seguro dentro de un fragmento de JavaScript
    private fun jsString(texto: String): String {
        val sb = StringBuilder("'")
        for (c in texto) {
            when {
                c == '\\' -> sb.append("\\\\")
                c == '\'' -> sb.append("\\'")
                c.code < 0x20 || c == ' ' || c == ' ' || c == '<' || c == '>' ->
                    sb.append(String.format("\\u%04x", c.code))
                else -> sb.append(c)
            }
        }
        return sb.append("'").toString()
    }

    private fun esMiServidor(uri: Uri): Boolean {
        val propio = Uri.parse(getServerUrl())
        return uri.scheme == propio.scheme && uri.host == propio.host && uri.port == propio.port
    }

    private fun injectFormFactor() {
        val form = if (resources.configuration.smallestScreenWidthDp >= 600) "tablet" else "phone"
        val js = "document.documentElement.dataset.native='android';" +
            "document.documentElement.dataset.form='$form';" +
            // Anota el nombre de cada <a download> antes de que el WebView lo pierda (ver setDownloadListener)
            "if(!window.__nexusDescargaLista){window.__nexusDescargaLista=1;document.addEventListener('click',function(e){" +
            "var a=e.target&&e.target.closest?e.target.closest('a[download]'):null;" +
            "if(a)window.__nexusDescarga={h:a.href,n:a.getAttribute('download')||''};},true);}" +
            "if(typeof app!=='undefined'&&app&&app.applyFormFactor)app.applyFormFactor();"
        webView.evaluateJavascript(js, null)
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        injectFormFactor()
    }

    private fun setupBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })
    }

    private fun hasAudioPermission(): Boolean =
        ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    private enum class DialogoServidor { BIENVENIDA, SIN_CONEXION, CERTIFICADO, CAMBIAR }

    /**
     * Pide o corrige la dirección del servidor.
     * [actual] la dirección guardada (null en el primer arranque); [motivo] por qué se abre.
     */
    private fun showServerConfigDialog(actual: String?, motivo: DialogoServidor = DialogoServidor.BIENVENIDA) {
        val fallida = if (motivo == DialogoServidor.BIENVENIDA) null else actual
        if (isFinishing || serverDialog?.isShowing == true) return
        val pad = (20 * resources.displayMetrics.density).toInt()
        val input = EditText(this).apply {
            setText(getServerUrl())
            hint = "192.168.1.20:8000"
            setSingleLine(true)
        }
        val aviso = TextView(this).apply {
            setText(R.string.servidor_http_aviso)
            textSize = 12f
            setPadding(0, pad / 2, 0, 0)
        }
        val contenido = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad / 2, pad, 0)
            addView(input)
            addView(aviso)
        }
        val mensaje = when (motivo) {
            DialogoServidor.BIENVENIDA -> getString(R.string.servidor_bienvenida)
            DialogoServidor.SIN_CONEXION -> getString(R.string.servidor_error, fallida)
            DialogoServidor.CERTIFICADO -> getString(R.string.servidor_certificado, fallida)
            DialogoServidor.CAMBIAR -> getString(R.string.servidor_cambiar, fallida)
        }

        val builder = AlertDialog.Builder(this)
            .setTitle(R.string.servidor_titulo)
            .setMessage(mensaje)
            .setView(contenido)
            .setPositiveButton(R.string.servidor_conectar, null)
            .setCancelable(fallida != null)
        when (motivo) {
            DialogoServidor.BIENVENIDA -> {}
            DialogoServidor.CAMBIAR -> builder.setNegativeButton(R.string.servidor_cancelar, null)
            else -> builder.setNegativeButton(R.string.servidor_reintentar) { _, _ -> cargarConIntent(getServerUrl()) }
        }
        val dialog = builder.create()
        dialog.setOnShowListener {
            // El botón no cierra el diálogo si la dirección no vale
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val url = normalizarServidor(input.text.toString())
                if (url == null) {
                    Toast.makeText(this, R.string.servidor_invalido, Toast.LENGTH_SHORT).show()
                    return@setOnClickListener
                }
                if (url != getServerUrl()) {
                    // Otro servidor: la sesión del widget era del anterior; la app la vuelve a dar al entrar
                    NotasStore.setSession(this, "", "")
                }
                setServerUrl(url)
                dialog.dismiss()
                cargarConIntent(url)
            }
        }
        dialog.setOnDismissListener { serverDialog = null }
        serverDialog = dialog
        dialog.show()
    }

    override fun onDestroy() {
        serverDialog?.dismiss()
        voz?.destruir()
        webView.destroy()
        super.onDestroy()
    }
}
