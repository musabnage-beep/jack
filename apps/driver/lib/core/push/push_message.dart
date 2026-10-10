import 'package:flutter/foundation.dart';

import '../../app/router.dart';

/// A UUID, and nothing that merely looks like one.
///
/// Every id the server puts in a `data` map is a v4 UUID, so anything else is
/// either a bug or a forgery, and this is the one place the app can tell the
/// difference cheaply.
final RegExp _uuid = RegExp(
  r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
  caseSensitive: false,
);

/// One push, as it arrives on the handset.
///
/// A plain value type rather than the plugin's `RemoteMessage`, for two reasons
/// that both come down to the same thing: this is the only shape the rest of the
/// app sees, so the rest of the app does not depend on Firebase. Tests construct
/// these directly, and a build with no `google-services.json` produces none of
/// them without any of the code downstream noticing.
@immutable
class PushMessage {
  const PushMessage({
    required this.id,
    this.title,
    this.body,
    this.data = const <String, String>{},
  });

  /// The transport's own id for this message, used to recognise a redelivery.
  ///
  /// Empty when the platform did not supply one, which is why [dedupeKey] falls
  /// back to the payload rather than trusting this to be present.
  final String id;

  final String? title;
  final String? body;

  /// The flat string map the server built. Never nested - FCM cannot carry a
  /// nested object, it arrives as the literal text `[object Object]`.
  final Map<String, String> data;

  String? get type => data['type'];
  String? get orderNumber => data['orderNumber'];

  /// The order this message is about, if it names a real-looking one.
  ///
  /// Note that this is *not* the same question as "where should a tap go" - see
  /// [route]. A cancellation names an order the driver may no longer read.
  String? get orderId {
    final String? id = data['orderId'];
    return (id != null && _uuid.hasMatch(id)) ? id : null;
  }

  /// Where a tap on this notification should land, or null to stay put.
  ///
  /// The destination is *derived* from the payload's `screen` key, never read
  /// from it as a path. A `screen` the app does not recognise navigates nowhere
  /// at all, and an `orderId` that is not a UUID is dropped before it can be
  /// interpolated into a route - so no push, however it was crafted, can send
  /// the app to a location this switch does not name.
  ///
  /// This is a convenience and not the authorisation. `/orders/:id` opens a
  /// screen that fetches `GET /driver/orders/:id`, which answers 404 for an
  /// order that is not this driver's - so the worst a wrong id achieves is an
  /// error page, and it achieves it on the server's say-so rather than the
  /// app's.
  String? get route => switch (data['screen']) {
    'order' => orderId == null ? Routes.orders : Routes.order(orderId!),
    'orders' => Routes.orders,
    'earnings' => Routes.earnings,
    _ => null,
  };

  /// What makes "the same message" the same, for suppressing a second copy.
  ///
  /// FCM guarantees at-least-once delivery, the OS can replay a tray tap as
  /// both an initial message and an open event, and the server itself may send
  /// an acknowledgement and a resolution seconds apart. The transport id tells
  /// the first two apart from a genuinely new message; when it is missing, the
  /// payload's own identity is the next best thing, and it is good enough
  /// because the server already keyed the row it came from the same way.
  ///
  /// Deliberately not `dedupeKey` from the server: that column is never sent to
  /// the handset. It names a notification that a second employee's action might
  /// legitimately duplicate, and a client that trusted it to decide what to
  /// show would be making a server's decision with a client's information.
  String get dedupeKey {
    if (id.isNotEmpty) return id;
    final String subject =
        data['issueId'] ?? data['settlementId'] ?? data['orderId'] ?? '';
    return '${type ?? 'unknown'}:$subject:${title ?? ''}:${body ?? ''}';
  }

  /// True when there is something worth putting in front of the driver.
  ///
  /// A data-only message with no words is a signal to refresh, not news, and
  /// showing an empty banner for one would be worse than showing nothing.
  bool get hasText => (title ?? '').isNotEmpty || (body ?? '').isNotEmpty;
}
