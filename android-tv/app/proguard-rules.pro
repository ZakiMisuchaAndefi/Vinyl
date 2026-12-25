# Keep Media3 & Vinyl classes intact under R8
-keepattributes *Annotation*
-dontwarn okhttp3.**
-dontwarn okio.**
-keep class id.vinyl.tv.model.** { *; }
