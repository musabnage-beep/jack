import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';
import 'package:provider/single_child_widget.dart';

import '../data/address_repository.dart';
import '../data/catalog_repository.dart';
import '../data/order_repository.dart';
import '../data/payment_repository.dart';
import '../state/address_controller.dart';
import '../state/branch_controller.dart';
import '../state/cart_controller.dart';
import '../state/catalog_controller.dart';
import '../state/orders_controller.dart';
import '../state/session_controller.dart';
import '../state/settings_controller.dart';
import '../state/tracking_controller.dart';
import '../theme/app_theme.dart';
import 'dependencies.dart';
import 'router.dart';

/// The root widget.
///
/// [Dependencies] is built and owned by `main` and merely *published* here, so
/// a hot reload of this widget cannot silently discard the API client along
/// with the customer's session. The controllers are handed to `provider` with
/// `.value` constructors for the same reason: they have a lifetime longer than
/// this element, and letting the tree dispose them would close the app's state
/// on a rebuild.
class JackApp extends StatefulWidget {
  const JackApp({required this.dependencies, super.key});

  final Dependencies dependencies;

  @override
  State<JackApp> createState() => _JackAppState();
}

class _JackAppState extends State<JackApp> {
  late final GoRouter _router;

  @override
  void initState() {
    super.initState();
    _router = buildRouter(
      session: widget.dependencies.session,
      branch: widget.dependencies.branch,
      rootNavigatorKey: GlobalKey<NavigatorState>(debugLabel: 'root'),
    );

    // Not awaited before the first frame: the splash screen is a real screen
    // with the brand on it, and holding a black window until the network
    // answers would make a cold start look like a crash.
    unawaited(widget.dependencies.bootstrap());
  }

  @override
  void dispose() {
    _router.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final Dependencies d = widget.dependencies;

    return MultiProvider(
      providers: <SingleChildWidget>[
        ChangeNotifierProvider<SessionController>.value(value: d.session),
        ChangeNotifierProvider<BranchController>.value(value: d.branch),
        ChangeNotifierProvider<CartController>.value(value: d.cart),
        ChangeNotifierProvider<CatalogController>.value(
          value: d.catalogController,
        ),
        ChangeNotifierProvider<OrdersController>.value(
          value: d.ordersController,
        ),
        ChangeNotifierProvider<AddressController>.value(
          value: d.addressController,
        ),
        ChangeNotifierProvider<SettingsController>.value(value: d.settings),
        ChangeNotifierProvider<TrackingController>.value(value: d.tracking),
        Provider<CatalogRepository>.value(value: d.catalog),
        Provider<OrderRepository>.value(value: d.orders),
        Provider<PaymentRepository>.value(value: d.payments),
        Provider<AddressRepository>.value(value: d.addresses),
      ],
      child: MaterialApp.router(
        title: 'جاك ماركت',
        debugShowCheckedModeBanner: false,
        theme: AppTheme.light(),
        darkTheme: AppTheme.dark(),
        // Pinned to light. The brand is the purple-on-white of the reference
        // pack, and a customer whose phone is in dark mode would otherwise be
        // shown a theme the design was never drawn for - which reads as a
        // different, half-finished app rather than as "dark mode".
        themeMode: ThemeMode.light,
        routerConfig: _router,
        // The UI is Arabic and right-to-left, matching the two dashboards.
        // `ar` without a region: the copy is Modern Standard Arabic and a
        // region tag would imply variants that do not exist here.
        locale: const Locale('ar'),
        supportedLocales: const <Locale>[Locale('ar'), Locale('en')],
        localizationsDelegates: const <LocalizationsDelegate<Object>>[
          GlobalMaterialLocalizations.delegate,
          GlobalWidgetsLocalizations.delegate,
          GlobalCupertinoLocalizations.delegate,
        ],
        builder: (BuildContext context, Widget? child) =>
            MediaQuery.withClampedTextScaling(
              // A customer running the system font at 200% must still be able to
              // read a price, but past this the bottom bar's five labels stop
              // fitting on any phone and the screen becomes unusable rather than
              // merely large.
              maxScaleFactor: 1.6,
              child: child ?? const SizedBox.shrink(),
            ),
      ),
    );
  }
}
