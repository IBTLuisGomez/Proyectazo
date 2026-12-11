# Proguard rules for Nexus
-keepattributes JavascriptInterface
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
# El puente entero: la web lo llama por nombre
-keep class com.nexus.orb.NexusNativeBridge { *; }
