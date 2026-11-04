import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:google_maps_flutter/google_maps_flutter.dart';

import '../core/tracking/route_rules.dart';
import '../models/delivery_route.dart';
import '../theme/colors.dart';
import '../theme/tokens.dart';

/// The map on the order screen. A picture, and nothing more.
///
/// Every decision about what may be drawn was already made by [DeliveryMapView]:
/// which pins are safe to place, whether there is a line, whether there is an
/// arrival time. Nothing here validates a coordinate or falls back to one, so
/// there is no path through this widget that puts a pin somewhere the order is
/// not.
///
/// It is read-only on purpose. There is no "navigate" control inside it and no
/// turn-by-turn: that goes to whichever map app the driver already trusts, by way
/// of the `geo:` handoff on the address card. A wrong instruction at a junction is
/// a far worse failure than a missing picture, and this app is not the thing that
/// should be giving it.
///
/// It is also allowed to fail. A build with no Maps SDK key renders an empty grey
/// surface, and that is the whole cost: the coordinates, the distance, the arrival
/// time and the navigation button all live in text on the card around it, so a
/// driver whose map will not load can still do the delivery.
class DeliveryMap extends StatefulWidget {
  const DeliveryMap({
    required this.view,
    this.height = kInlineMapHeight,
    this.borderRadius = Radii.cardRadius,
    super.key,
  });

  final DeliveryMapView view;

  /// Null fills whatever box the parent gives it, which is how the full-screen
  /// map is built. The default is the inline card's height.
  final double? height;

  final BorderRadius borderRadius;

  @override
  State<DeliveryMap> createState() => _DeliveryMapState();
}

/// Tall enough to show a turn, short enough to leave the address on screen.
const double kInlineMapHeight = 220;

/// The zoom used when there is exactly one point, because a box of zero size
/// makes `newLatLngBounds` zoom to maximum - a street name and no context.
const double _singlePointZoom = 15;

/// Padding in logical pixels, so the two pins are not against the frame edge.
const double _boundsPadding = 56;

class _DeliveryMapState extends State<DeliveryMap> {
  /// Resolved once the platform view exists. Awaited rather than null-checked, so
  /// a route that arrives before the surface does still moves the camera when it
  /// appears instead of being dropped.
  final Completer<GoogleMapController> _controller =
      Completer<GoogleMapController>();

  /// The framed points the camera was last moved to.
  ///
  /// Refit when the shape of the journey changes - a driver who has turned a
  /// corner has moved it, and a camera left where it was would be showing the
  /// road they were on. But `didUpdateWidget` fires on every parent rebuild,
  /// and the parent rebuilds for things that are not a movement: a ten-second
  /// "last updated" ticker, a thirty-second re-price that returned the same
  /// road. Animating for those left the map permanently mid-ease, which reads
  /// as a map that cannot settle. Comparing the points is what "a new fix"
  /// always meant.
  List<Coordinates>? _fitted;

  @override
  void didUpdateWidget(DeliveryMap oldWidget) {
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
    final JackColors c = context.colors;
    final List<Coordinates> points = widget.view.framed;

    // Nothing to look at. Not an empty map centred on a default - there is no
    // honest centre for a journey with no known endpoints.
    if (points.isEmpty) return const SizedBox.shrink();

    return ClipRRect(
      borderRadius: widget.borderRadius,
      child: SizedBox(
        height: widget.height,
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
          polylines: _polylines(c),

          // The blue dot is deliberately off. The driver's position on this map
          // is the fix this app took and uploaded; Google's own location layer
          // would draw a second, independently sourced dot beside it, and when
          // the two disagreed the driver would have no way to tell which one the
          // customer is being shown.
          myLocationEnabled: false,
          myLocationButtonEnabled: false,

          // The map is inside a scrolling list. Without an eager recogniser the
          // list claims every vertical drag and the map can only be panned
          // sideways, which on a north-south street is no panning at all.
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
            BitmapDescriptor.hueAzure,
          ),
          infoWindow: const InfoWindow(title: 'موقعك'),
        ),
    };
  }

  Set<Polyline> _polylines(JackColors c) {
    if (widget.view.line.length < 2) return const <Polyline>{};

    return <Polyline>{
      Polyline(
        polylineId: const PolylineId('route'),
        points: widget.view.line.map(_latLng).toList(growable: false),
        color: c.primary,
        width: 5,
      ),
    };
  }
}

LatLng _latLng(Coordinates point) => LatLng(point.latitude, point.longitude);

/// The smallest box containing every point.
///
/// Built by hand rather than by folding `LatLngBounds.fromLatLngs`, which does not
/// exist: the constructor asserts southwest is south and west of northeast, and
/// getting that backwards throws rather than drawing something slightly wrong.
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
