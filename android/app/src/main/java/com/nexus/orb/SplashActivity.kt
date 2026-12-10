package com.nexus.orb

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.widget.Button
import android.widget.VideoView
import androidx.appcompat.app.AppCompatActivity

/**
 * Vídeo de bienvenida. Solo se ve la primera vez: en el uso diario, cada segundo entre abrir la app
 * y poder apuntar algo cuenta, así que después se entra directo.
 */
class SplashActivity : AppCompatActivity() {

    private var videoView: VideoView? = null
    private var isNavigated = false

    private val PREFS = "NexusOrbPrefs"
    private val KEY_VISTO = "splash_visto"

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val prefs = getSharedPreferences(PREFS, MODE_PRIVATE)
        if (prefs.getBoolean(KEY_VISTO, false)) {
            navigateToMain(animar = false)
            return
        }
        prefs.edit().putBoolean(KEY_VISTO, true).apply()

        setContentView(R.layout.activity_splash)
        Margenes.aplicar(this, findViewById(R.id.splash_root))

        val video: VideoView = findViewById(R.id.splashVideoView)
        videoView = video
        // Un solo botón para entrar: «Omitir» y «Entrar» hacían lo mismo
        findViewById<Button>(R.id.btnSkipSplash).visibility = View.GONE
        findViewById<Button>(R.id.btnEnterApp).setOnClickListener { navigateToMain() }

        video.setVideoURI(Uri.parse("android.resource://" + packageName + "/" + R.raw.nexus_orb_neon))
        video.setOnPreparedListener { mp ->
            mp.isLooping = false
            mp.setVolume(0f, 0f)
            video.start()
        }
        video.setOnCompletionListener { navigateToMain() }
    }

    private fun navigateToMain(animar: Boolean = true) {
        if (isNavigated) return
        isNavigated = true
        videoView?.stopPlayback()
        startActivity(Intent(this, MainActivity::class.java))
        if (animar) {
            @Suppress("DEPRECATION")
            overridePendingTransition(android.R.anim.fade_in, android.R.anim.fade_out)
        }
        finish()
    }
}
