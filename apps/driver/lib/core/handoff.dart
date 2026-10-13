/// Handing a delivery off to the apps the handset already has.
///
/// The dialer and the map app are better at their jobs than this app will ever
/// be, and a driver already trusts them. Both handoffs degrade rather than
/// failing: a phone with no map app gets a sentence saying so, and the written
/// address and phone number on the order screen are enough to finish the
/// delivery without either.
library;

import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../models/delivery_route.dart';
import '../models/order.dart';
import 'phone.dart';
import 'tracking/route_rules.dart';

/// Dials the customer, or says the handset cannot.
Future<void> callCustomer(BuildContext context, String phone) async {
  await _launch(
    context,
    Uri(scheme: 'tel', path: dialable(phone)),
    'لا يوجد تطبيق اتصال على هذا الجهاز.',
  );
}

/// Hands the destination to the installed map app.
///
/// Coordinates when they are usable, and only then. A saved location that fails
/// validation - an unset column that arrived as (0, 0), a point in another
/// country - is not handed over as a pin, because a map app told to navigate to
/// the Atlantic will do exactly that and say nothing.
///
/// The fallback is a *search* for the written address, which is a different
/// thing from a destination: `geo:0,0?q=...` is the documented form for "look
/// this up", the zeros are the scheme's placeholder rather than a place, and the
/// driver gets a list of candidates to choose from instead of a confident route
/// to nowhere. It is only reached when there is no coordinate to prefer.
Future<void> navigateToAddress(
  BuildContext context,
  DeliveryAddress address,
) async {
  final Coordinates destination = Coordinates(
    latitude: address.latitude,
    longitude: address.longitude,
  );

  final Uri target;
  if (isServiceableCoordinate(destination)) {
    // The query repeats the coordinates so apps that ignore the path still
    // land on the right point.
    final String point = '${address.latitude},${address.longitude}';
    target = Uri.parse('geo:$point?q=$point');
  } else {
    target = Uri.parse('geo:0,0?q=${Uri.encodeComponent(address.oneLine)}');
  }

  await _launch(context, target, 'لا يوجد تطبيق خرائط على هذا الجهاز.');
}

Future<void> _launch(BuildContext context, Uri uri, String onMissing) async {
  final ScaffoldMessengerState messenger = ScaffoldMessenger.of(context);
  final bool opened = await launchUrl(
    uri,
    mode: LaunchMode.externalApplication,
  ).catchError((Object _) => false);
  if (!opened) {
    messenger.showSnackBar(SnackBar(content: Text(onMissing)));
  }
}
