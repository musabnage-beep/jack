import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:google_maps_flutter/google_maps_flutter.dart';

import '../core/tracking/route_rules.dart';
import '../models/common.dart';
import '../theme/colors.dart';
import '../theme/tokens.dart';

/// The delivery map on the order screen. A picture, and nothing more.
///
/// Every decision about what may be drawn was already made by [TrackingMapView]:
/// whether the window is open at all, which pins are safe to place, whether there
/// is a line. Nothing here validates a coordinate or falls back to one, so there
/// is no path through this widget that puts a marker somewhere nobody is.
///
/// It is read-only. There are no controls beyond pan and zoom, because a customer
/// watching a van arrive has nothing to do with a map except look at it - and the
/// "عرض على الخريطة" button on the card below still hands the last-known point to
/// a full-screen app for anyone who wants one.
///
/// It is also allowed to fail. A build with no Maps SDK key renders an empty grey
/// rectangle, and that is the whole cost: the driver's name, the arrival time, the
/// distance and the age of the last update all live in text on the card around it,
/// so a customer whose map will not load still knows everything the map was
/// saying.
class TrackingMap extends StatefulWidget {
  const TrackingMap({required this.view, required this.isStale, super.key});

  final TrackingMapView view;

  /// Whether the newest fix is old enough that the marker must be labelled as a
  /// last-known position rather than a live one. The marker is still drawn - a
  /// position from three minutes ago is genuinely useful - but it is drawn grey
  /// and it says so when tapped, so the picture and the sentence underneath it
  /// cannot be read as making different claims.
  final bool isStale;

  @override
  State<TrackingMap> createState() => _TrackingMapState();
}

/// Tall enough to show a turn, short enough to leave the order's items on screen.
const double _mapHeight = 200;

/// The zoom used when there is exactly one point, because a box of zero size
/// makes `newLatLngBounds` zoom to maximum - a street name and no context.
const double _singlePointZoom = 15;

/// Padding in logical pixels, so the two pins are not against the frame edge.
const double _boundsPadding = 48;

class _TrackingMapState extends State<TrackingMap> {
  /// Resolved once the platform view exists. Awaited rather than null-checked, so
  /// a fix that arrives before the surface does still moves the camera when it
  /// appears instead of being dropped.
  final Completer<GoogleMapController> _controller =
      Completer<GoogleMapController>();

  /// The framed points the camera was last moved to.
  ///
  /// Refit when the shape of the journey changes - a driver who has turned a
  /// corner has changed it, and a camera left where it was would be showing the
  /// road they were on. But `didUpdateWidget` fires on every parent rebuild,
  /// and on this screen the parent rebuilds for things that are not a movement:
  /// a ten-second ticker that only ages the "آخر تحديث" line, a thirty-second
  /// re-price that returned the same road. Animating for those left the map
  /// permanently mid-ease while the customer was watching it, which reads as a
  /// map that cannot settle. Comparing the points is what "a new fix" always
  /// meant.
  List<Coordinates>? _fitted;

  @override
  void didUpdateWidget(TrackingMap oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (listEquals(widget.view.framed, _fitted)) return;
    unawaited(_fit());
  }

  Future<void> _fit() async {
    final List<Coordinates> points = widget.view.framed;
    if (points.isEmpty) return;

    // Recorded before the await, so a rebuild landing while the controller is
    // still resolving does not queue a second animation to the same place.
    _fitted = points;

    final GoogleMapController controller = await _controller.future;
    await controller.animateCamera(_cameraFor(points));
  }

  CameraUpdate _cameraFor(List<Coordinates> points) {
    if (points.length == 1) {
      return CameraUpdate.newLatLngZoom(
        _latLng(points.first),
        _singlePointZoom,
      );
    }
    return CameraUpdate.newLatLngBounds(_boundsOf(points), _boundsPadding);
  }

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final List<Coordinates> points = widget.view.framed;

    // Nothing to look at. Not an empty map centred on a default - there is no
    // honest centre for a journey with no known endpoints.
    if (points.isEmpty) return const SizedBox.shrink();

    return ClipRRect(
      borderRadius: Radii.cardRadius,
      child: SizedBox(
        height: _mapHeight,
        width: double.infinity,
        child: GoogleMap(
          initialCameraPosition: CameraPosition(
            target: _latLng(points.first),
            zoom: _singlePointZoom,
          ),
          onMapCreated: (GoogleMapController controller) {
            if (!_controller.isCompleted) _controller.complete(controller);
            unawaited(_fit());
          },
          markers: _markers(),
          polylines: _polylines(colors),

          // The customer's own position is not on this map. It is not needed -
          // the destination pin is their address, which is where they are
          // waiting - and asking for a location permission to draw a dot on
          // top of it would be collecting a position for no reason.
          myLocationEnabled: false,
          myLocationButtonEnabled: false,

          // The map sits inside a scrolling screen. Without an eager recogniser
          // the scroll view claims every vertical drag and the map can only be
          // panned sideways, which on a north-south street is no panning at all.
          gestureRecognizers: <Factory<OneSequenceGestureRecognizer>>{
            Factory<OneSequenceGestureRecognizer>(EagerGestureRecognizer.new),
          },

          zoomControlsEnabled: false,
          mapToolbarEnabled: false,
          compassEnabled: false,
          tiltGesturesEnabled: false,
          rotateGesturesEnabled: false,
          liteModeEnabled: false,
        ),
      ),
    );
  }

  Set<Marker> _markers() {
    final Coordinates? door = widget.view.destination;
    final Coordinates? driver = widget.view.driver;

    return <Marker>{
      if (door != null)
        Marker(
          markerId: const MarkerId('destination'),
          position: _latLng(door),
          infoWindow: const InfoWindow(title: 'عنوان التوصيل'),
        ),
      if (driver != null)
        Marker(
          markerId: const MarkerId('driver'),
          position: _latLng(driver),
          icon: BitmapDescriptor.defaultMarkerWithHue(
            widget.isStale
                ? BitmapDescriptor.hueCyan
                : BitmapDescriptor.hueAzure,
          ),
          infoWindow: InfoWindow(
            title: widget.isStale ? 'آخر موقع معروف للسائق' : 'موقع السائق',
          ),
        ),
    };
  }

  Set<Polyline> _polylines(JackColors colors) {
    if (widget.view.line.length < 2) return const <Polyline>{};

    return <Polyline>{
      Polyline(
        polylineId: const PolylineId('route'),
        points: widget.view.line.map(_latLng).toList(growable: false),
        color: colors.primary,
        width: 5,
      ),
    };
  }
}

LatLng _latLng(Coordinates point) => LatLng(point.latitude, point.longitude);

/// The smallest box containing every point.
///
/// Built by hand rather than by folding `LatLngBounds.fromLatLngs`, which does
/// not exist: the constructor asserts southwest is south and west of northeast,
/// and getting that backwards throws rather than drawing something slightly
/// wrong.
LatLngBounds _boundsOf(List<Coordinates> points) {
  double minLatitude = points.first.latitude;
  double maxLatitude = points.first.latitude;
  double minLongitude = points.first.longitude;
  double maxLongitude = points.first.longitude;

  for (final Coordinates point in points) {
    if (point.latitude < minLatitude) minLatitude = point.latitude;
    if (point.latitude > maxLatitude) maxLatitude = point.latitude;
    if (point.longitude < minLongitude) minLongitude = point.longitude;
    if (point.longitude > maxLongitude) maxLongitude = point.longitude;
  }

  return LatLngBounds(
    southwest: LatLng(minLatitude, minLongitude),
    northeast: LatLng(maxLatitude, maxLongitude),
  );
}
