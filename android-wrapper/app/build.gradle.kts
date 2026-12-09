plugins {
    id("com.android.application")
}

android {
    namespace = "com.msmi.music"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.msmi.music"
        minSdk = 23
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
    }

    buildTypes {
        release {
            // Debug signing makes this APK installable for direct testing.
            // Replace with a private upload key before publishing to Google Play.
            signingConfig = signingConfigs.getByName("debug")
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
