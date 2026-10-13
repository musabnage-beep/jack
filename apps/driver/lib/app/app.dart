import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';
import 'package:provider/single_child_widget.dart';

import '../core/api/api_client.dart';
import '../core/auth/token_store.dart';
import '../core/push/push_messages.dart';
import '../core/tracking/location_source.dart';
import '../data/auth_repository.dart';
import '../data/driver_repository.dart';
import '../data/notifications_repository.dart';
import '../data/orders_repository.dart';
import '../data/support_repository.dart';
import '../data/tracking_repository.dart';
import '../state/earnings_controller.dart';
import '../state/orders_controller.dart';
import '../state/push_controller.dart';
import '../state/session_controller.dart';
import '../state/shift_controller.dart';
import '../state/tracking_controller.dart';
import '../theme/app_theme.dart';
import '../widgets/push_notice.dart';
import 'router.dart';

/// The composition root.
///
/// Everything is built once, here, and handed down with `.value` providers.
/// Constructing an `ApiClient` per screen would mean several token stores racing
/// each other through a refresh, which the server reads as a stolen credential
/// and answers by revoking the whole session.
class DriverApp extends StatefulWidget {
  const DriverApp({super.key});

  @override
  State<DriverApp> createState() => _DriverAppState();
}

class _DriverAppState extends State<DriverApp> {
  late final ApiClient _api;
  late final AuthRepository _auth;
  late final DriverRepository _drivers;
  late final NotificationsRepository _devices;
  late final OrdersRepository _ordersApi;
  late final SupportRepository _support;
  late final TrackingRepository _trackingApi;

  late final SessionController _session;
  late final ShiftController _shift;
  late final OrdersController _orders;
  late final EarningsController _earnings;
  late final PushController _push;
  late final TrackingController _tracking;

  late final GoRouter _router;

  @override
  void initState() {
    super.initState();

    _api = ApiClient(tokens: TokenStore());
    _auth = AuthRepository(_api);
    _drivers = DriverRepository(_api);
    _devices = NotificationsRepository(_api);
    _ordersApi = OrdersRepository(_api);
    _support = SupportRepository(_api);
    _trackingApi = TrackingRepository(_api);

    _session = SessionController(api: _api, auth: _auth);
    _shift = ShiftController(_drivers);
    _orders = OrdersController(_ordersApi);
    _earnings = EarningsController(_drivers);
    _push = PushController(
      messages: FirebasePushMessages(),
      notifications: _devices,
    );
    _tracking = TrackingController(
      location: const GeolocatorLocationSource(),
      tracking: _trackingApi,
    );

    // A notification is never applied, only followed up on. A cancellation
    // arriving by push makes the app ask the server what this driver's list is
    // now; it does not remove a card on the strength of the payload, because a
    // payload is a copy and the list is the record.
    _push.onRefresh = _orders.refreshActive;

    // The tracking window follows the order's status, and the order's status is
    // whatever the server last said. Wiring it here rather than from a screen is
    // the point: a delivery is tracked because it is out for delivery, not
    // because somebody happens to be looking at it, and a driver who closes the
    // order screen to open their maps app must not go dark.
    _orders.addListener(_onOrdersChanged);

    // Signing out must leave nothing behind. Two drivers sharing a handset is
    // ordinary in a branch, and the second one must not open the app onto the
    // first one's address list.
    _session.addListener(_onSessionChanged);

    _router = buildRouter(_session);

    // Tapping a notification navigates, and nothing more. The destination is
    // derived from the payload by `PushMessage.route`, which can only produce
    // one of a handful of locations this app names - and the order screen it
    // lands on fetches the order from the server, which answers 404 for an
    // order that is not this driver's. So the push decides *where to look*,
    // never *what may be seen*.
    _push.onRoute = _router.go;

    _session.bootstrap();
  }

  void _onOrdersChanged() {
    unawaited(_tracking.syncWith(_orders.currentOrder));
  }

  void _onSessionChanged() {
    switch (_session.status) {
      case SessionStatus.authenticated:
        // Registering the handset is tied to the session and not to the splash
        // screen, so a driver who signs in on a phone that has never had this
        // app before is reachable by dispatch within the same second - and the
        // registration is an upsert, so the restored-session case costs one
        // round trip and changes nothing.
        unawaited(_push.signedIn());
      case SessionStatus.anonymous:
        unawaited(_tracking.reset());
        // Deletes the handset's push token. Two drivers sharing a branch phone
        // is ordinary, and the second one must not get the first one's next
        // assignment on their lock screen.
        unawaited(_push.reset());
        _shift.reset();
        _orders.reset();
        _earnings.reset();
      case SessionStatus.unknown:
        break;
    }
  }

  @override
  void dispose() {
    _session.removeListener(_onSessionChanged);
    _orders.removeListener(_onOrdersChanged);
    _router.dispose();
    _tracking.dispose();
    _push.dispose();
    _earnings.dispose();
    _orders.dispose();
    _shift.dispose();
    _session.dispose();
    _api.close();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return MultiProvider(
      providers: <SingleChildWidget>[
        Provider<ApiClient>.value(value: _api),
        Provider<AuthRepository>.value(value: _auth),
        Provider<DriverRepository>.value(value: _drivers),
        Provider<NotificationsRepository>.value(value: _devices),
        Provider<OrdersRepository>.value(value: _ordersApi),
        Provider<SupportRepository>.value(value: _support),
        Provider<TrackingRepository>.value(value: _trackingApi),
        ChangeNotifierProvider<SessionController>.value(value: _session),
        ChangeNotifierProvider<ShiftController>.value(value: _shift),
        ChangeNotifierProvider<OrdersController>.value(value: _orders),
        ChangeNotifierProvider<EarningsController>.value(value: _earnings),
        ChangeNotifierProvider<PushController>.value(value: _push),
        ChangeNotifierProvider<TrackingController>.value(value: _tracking),
      ],
      child: MaterialApp.router(
        title: 'جاك - المندوب',
        debugShowCheckedModeBanner: false,
        routerConfig: _router,
        theme: AppTheme.light(),
        darkTheme: AppTheme.dark(),
        // Arabic is not a preference here, it is the product. The locale is
        // pinned rather than read from the handset so a driver whose phone is in
        // English still gets the interface their branch trained them on, and so
        // the whole tree lays out right-to-left.
        locale: const Locale('ar'),
        supportedLocales: const <Locale>[Locale('ar'), Locale('en')],
        localizationsDelegates: const <LocalizationsDelegate<Object>>[
          GlobalMaterialLocalizations.delegate,
          GlobalWidgetsLocalizations.delegate,
          GlobalCupertinoLocalizations.delegate,
        ],
        builder: (BuildContext context, Widget? child) =>
            // Accessibility settings on a work phone can be extreme. Clamping
            // keeps a driver's action button on screen instead of pushing it
            // below the fold where it cannot be pressed.
            MediaQuery.withClampedTextScaling(
              maxScaleFactor: 1.6,
              // Inside the builder so one listener covers every route: the
              // operating system draws nothing for a push that arrives while
              // the app is open, and a notice that only worked on the screens
              // which remembered to subscribe would work on none of them.
              child: PushNotice(child: child ?? const SizedBox.shrink()),
            ),
      ),
    );
  }
}
