package com.nexus.orb.notas

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService

/**
 * Mosaico «Soltar» de Ajustes rápidos: bajar la cortina, tocar y apuntar, desde cualquier pantalla.
 * Abre el mismo cuadro que el widget «Soltar»; el pensamiento va al Pensadero (sin red, se envía después).
 */
class SoltarTileService : TileService() {

    override fun onStartListening() {
        super.onStartListening()
        qsTile?.apply {
            state = Tile.STATE_INACTIVE
            updateTile()
        }
    }

    override fun onClick() {
        super.onClick()
        // Con el móvil bloqueado, primero desbloquear: lo que se escribe no debe quedar a la vista
        if (isLocked) unlockAndRun { abrirSoltar() } else abrirSoltar()
    }

    @SuppressLint("StartActivityAndCollapseDeprecated")
    private fun abrirSoltar() {
        val intent = Intent(this, QuickAddActivity::class.java)
            .putExtra(NotasWidgets.EXTRA_MODE, NotasWidgets.MODE_SOLTAR)
            .setData(Uri.parse("nexus://soltar/tile"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            // Android 14+: solo se admite con PendingIntent
            startActivityAndCollapse(PendingIntent.getActivity(this, 0, intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
        } else {
            @Suppress("DEPRECATION")
            startActivityAndCollapse(intent)
        }
    }
}
