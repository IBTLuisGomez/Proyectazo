plugins {
    id("com.android.application")
}

android {
    namespace = "com.nexus.orb"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.nexus.orb"
        minSdk = 24  // Android 7: tabletas antiguas (java.time con desugaring)
        targetSdk = 36  // Google Play lo exige desde el 31/08/2026
        versionCode = 10
        versionName = "1.8.0"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    buildTypes {
        release {
            isMinifyEnabled = true  // R8: recorta y ofusca el APK publicado
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }
    // Kotlin usa el mismo destino que Java (17)
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
        isCoreLibraryDesugaringEnabled = true
    }
    buildFeatures {
        viewBinding = true
        buildConfig = true  // NexusNative.getNativeVersion() usa VERSION_NAME
    }
}

dependencies {
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.5")
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.6.1")
    implementation("com.google.android.material:material:1.14.0")
    implementation("androidx.constraintlayout:constraintlayout:2.1.4")
    implementation("androidx.webkit:webkit:1.11.0")
}
