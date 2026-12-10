package com.nexus.orb

import android.app.Activity
import android.view.View
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

/**
 * Desde Android 15 (targetSdk 35+) las apps se dibujan detrás de la barra de estado y la de
 * navegación. Se activa ese modo en todas las versiones (así se comporta igual en todas) y se
 * rellena la vista raíz para que la web no quede tapada. También deja sitio al teclado,
 * porque adjustResize ya no encoge la ventana en ese modo.
 */
object Margenes {
    fun aplicar(activity: Activity, root: View) {
        WindowCompat.setDecorFitsSystemWindows(activity.window, false)
        // Fondo oscuro: iconos claros en las barras del sistema
        WindowCompat.getInsetsController(activity.window, root).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val tipos = WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or
                WindowInsetsCompat.Type.ime()
            val m = insets.getInsets(tipos)
            view.setPadding(m.left, m.top, m.right, m.bottom)
            WindowInsetsCompat.CONSUMED
        }
    }
}
