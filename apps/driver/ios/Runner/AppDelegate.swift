import Flutter
import GoogleMaps
import UIKit

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    // The Maps SDK has no other way in. Unlike Android, where the key is a
    // manifest entry the SDK finds for itself, the iOS SDK must be handed one
    // before the first GMSMapView exists - and a map view created before this
    // call raises rather than drawing anything.
    //
    // The value is substituted into Info.plist at build time from MAPS_API_KEY in
    // ios/Flutter/Maps.xcconfig, which is not committed. A checkout without that
    // file leaves it empty, and the empty string is passed on deliberately: the
    // SDK answers an unauthorised key with a grey tile layer and a log line,
    // whereas skipping this call entirely throws on the first map. A driver with
    // no key configured should lose the picture of the road, not the screen that
    // carries the address and the delivery buttons.
    let key = Bundle.main.object(forInfoDictionaryKey: "MapsApiKey") as? String ?? ""
    GMSServices.provideAPIKey(key)

    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
  }
}
