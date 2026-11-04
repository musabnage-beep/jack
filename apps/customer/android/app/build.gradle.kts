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

// The upload keystore, read from `android/key.properties` and never committed.
//
// Follows the layout in Flutter's own signing guide - storeFile, storePassword,
// keyAlias, keyPassword - so the published instructions apply here unedited.
//
// Absent is a supported state, and the fallback below is why: without this file the
// release build is signed with the debug key, which keeps `flutter run --release`
// and a field-test APK working on a checkout that has no keystore. What it cannot
// do is reach a store - Play rejects a debug-signed upload - and that failure
// arrives at the end of an upload rather than at the start of a build, so the
// fallback warns rather than being quiet about it.
//
// Losing this keystore is unrecoverable once the app is published: Play identifies
// an app by its signing certificate and no appeal re-issues one. Back it up
// somewhere that is not this machine.
val keystoreProperties: Properties? =
    file("../key.properties").takeIf { it.exists() }?.let { keystore ->
        Properties().apply { keystore.inputStream().use { load(it) } }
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

    signingConfigs {
        // Declared only when there is a keystore to point it at. A config whose
        // storeFile is null fails the build at configuration time, which would take
        // `flutter test` and every debug build down with it.
        keystoreProperties?.let { props ->
            create("release") {
                storeFile = file(props.getProperty("storeFile"))
                storePassword = props.getProperty("storePassword")
                keyAlias = props.getProperty("keyAlias")
                keyPassword = props.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            signingConfig = signingConfigs.findByName("release")
                ?: signingConfigs.getByName("debug").also {
                    // `println`, not `logger.warn`: Gradle emits println at QUIET
                    // level, and `flutter build` swallows anything quieter. A
                    // warning nobody sees is the silence this exists to break.
                    println(
                        "jack: android/key.properties is missing, so this release is " +
                            "signed with the debug key. It will run on a handset and " +
                            "Google Play will reject it. See docs/DEPLOY-ANDROID.md."
                    )
                }
        }
    }
}

flutter {
    source = "../.."
}
