# ProGuard rules for FOODSYNC Android App

# Kotlin
-keep class kotlin.** { *; }
-keepclassmembers class **$WhenMappings { <fields>; }

# Gson / Network & Tag Data Models
-keep class com.example.myfirstapp.data.model.** { *; }
-keepclassmembers class com.example.myfirstapp.data.model.** { *; }
-keep class com.example.myfirstapp.network.** { *; }
-keepclassmembers class com.example.myfirstapp.network.** { *; }

# NFC & ZXing
-keep class android.nfc.** { *; }
-keep class com.journeyapps.barcodescanner.** { *; }
