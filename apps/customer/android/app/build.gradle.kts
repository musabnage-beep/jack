import java.util.Properties

plugins {
    id("com.android.application")
    id("kotlin-android")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

// The Maps SDK key, read from local.properties and never committed.
//
// It has to reach the manifest, because that is the only place the Android Maps SDK
// looks for it: there is no runtime API to hand it one, and a Flutter release build
// has no process environment to read at startup either. So it arrives as a manifest
// placeholder instead of being checked in beside the source.
//
// Empty is a supported value. A checkout with no key still builds and still runs -
// the delivery map renders as a grey rectangle, and the driver's name, the arrival
// time, the distance and the age of the last update are all in the text beside it,
// so the customer loses a picture and nothing else. A build that refused to compile
// without a Google billing account would be a worse failure than that.
//
// Restrict this key by package name and signing certificate in the Google Cloud
// console. It ships inside the APK and can be extracted from one; the protection is
// that it is useless anywhere else, not that it is secret.
val mapsApiKey: String = Properties().run {
    val properties = rootProject.file("local.properties")
    if (properties.exists()) properties.inputStream().use { load(it) }
    getProperty("maps.apiKey", "")
}

android {
    namespace = "sa.jackmarket.jack_customer"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = JavaVersion.VERSION_17.toString()
    }

    defaultConfig {
        // TODO: Specify your own unique Application ID (https://developer.android.com/studio/build/application-id.html).
        applicationId = "sa.jackmarket.jack_customer"
        // You can update the following values to match your application needs.
        // For more information, see: https://flutter.dev/to/review-gradle-config.
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName

        manifestPlaceholders["mapsApiKey"] = mapsApiKey
    }

    buildTypes {
        release {
            // TODO: Add your own signing config for the release build.
            // Signing with the debug keys for now, so `flutter run --release` works.
            signingConfig = signingConfigs.getByName("debug")
        }
    }
}

flutter {
    source = "../.."
}
