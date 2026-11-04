import java.util.Properties

plugins {
    id("com.android.application")
    id("kotlin-android")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

// Firebase, but only for a checkout that actually has a Firebase project.
//
// `com.google.gms.google-services` fails the build outright when
// `google-services.json` is missing - it is not a warning, the task errors - so
// applying it unconditionally would mean nobody could compile this app without
// somebody's service account. Applying it conditionally keeps the two cases
// honest: with the file, push works; without it, the app builds, runs, signs in
// and delivers orders, and `PushMessages` reports that this build has no push.
//
// The file is gitignored. It is not a secret - it ships inside every APK - but
// it names a specific Firebase project, and a fork that inherited ours would
// register its drivers' handsets against our sender id.
val googleServicesJson = file("google-services.json")
if (googleServicesJson.exists()) {
    apply(plugin = "com.google.gms.google-services")
}

// The Maps SDK key, read from local.properties and never committed.
//
// It has to reach the manifest, because that is the only place the Android Maps SDK
// looks for it: there is no runtime API to hand it one, and a Flutter release build
// has no process environment to read at startup either. So it arrives as a manifest
// placeholder instead of being checked in beside the source.
//
// Empty is a supported value. A checkout with no key still builds and still runs -
// the map renders as a grey surface, and every coordinate, distance and arrival time
// on the order screen is in the text beside it, so the delivery is unaffected. A
// build that refused to compile without a Google billing account would be a worse
// failure than a missing picture.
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
// This app needs a keystore of its own, not the customer app's. They are separate
// listings with separate application ids, one certificate per app is what Play
// expects, and sharing one would mean a single leak compromises both.
//
// Losing this keystore is unrecoverable once the app is published: Play identifies
// an app by its signing certificate and no appeal re-issues one. Back it up
// somewhere that is not this machine.
val keystoreProperties: Properties? =
    file("../key.properties").takeIf { it.exists() }?.let { keystore ->
        Properties().apply { keystore.inputStream().use { load(it) } }
    }

android {
    namespace = "com.jackmarket.jack_driver"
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
        applicationId = "com.jackmarket.jack_driver"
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
