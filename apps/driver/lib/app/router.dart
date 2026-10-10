import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../screens/earnings_screen.dart';
import '../screens/home_screen.dart';
import '../screens/login_screen.dart';
import '../screens/order_detail_screen.dart';
import '../screens/orders_screen.dart';
import '../screens/profile_screen.dart';
import '../screens/splash_screen.dart';
import '../screens/support_screen.dart';
import '../state/session_controller.dart';
import 'shell.dart';

/// Route paths, named once so a typo cannot become a silent 404.
abstract final class Routes {
  static const String splash = '/splash';
  static const String login = '/login';
  static const String home = '/';
  static const String orders = '/orders';
  static const String earnings = '/earnings';
  static const String profile = '/profile';
  static const String support = '/profile/support';

  static String order(String id) => '/orders/$id';
}

/// The router, with the one redirect that matters.
///
/// Authentication is enforced in exactly one place. Screens do not each check
/// whether someone is signed in - that pattern produces the screen that forgot,
/// and the screen that forgot is the one that leaks. Here there is a single
/// function that cannot be bypassed by any route.
///
/// This is a convenience, not a security boundary. Every request the app makes
/// is authorised again on the server by `JwtAuthGuard` and `RolesGuard`, and a
/// driver who reached these screens with a tampered client would still be
/// answered 401 or 403 by every endpoint behind them.
GoRouter buildRouter(SessionController session) {
  return GoRouter(
    initialLocation: Routes.splash,
    refreshListenable: session,
    redirect: (BuildContext context, GoRouterState state) {
      final String location = state.matchedLocation;

      return switch (session.status) {
        // Still restoring the stored session. Holding on the splash beats
        // guessing, because guessing wrong shows the login screen to a driver
        // who was already signed in.
        SessionStatus.unknown =>
          location == Routes.splash ? null : Routes.splash,
        SessionStatus.anonymous =>
          location == Routes.login ? null : Routes.login,
        SessionStatus.authenticated =>
          location == Routes.login || location == Routes.splash
              ? Routes.home
              : null,
      };
    },
    routes: <RouteBase>[
      GoRoute(
        path: Routes.splash,
        builder: (BuildContext context, GoRouterState state) =>
            const SplashScreen(),
      ),
      GoRoute(
        path: Routes.login,
        builder: (BuildContext context, GoRouterState state) =>
            const LoginScreen(),
      ),

      // One shell, four tabs, each with its own navigation stack, so opening an
      // order from الطلبات and switching to المستحقات and back returns to the
      // order rather than to the top of the list.
      StatefulShellRoute.indexedStack(
        builder:
            (
              BuildContext context,
              GoRouterState state,
              StatefulNavigationShell shell,
            ) => DriverShell(shell: shell),
        branches: <StatefulShellBranch>[
          StatefulShellBranch(
            routes: <RouteBase>[
              GoRoute(
                path: Routes.home,
                builder: (BuildContext context, GoRouterState state) =>
                    const HomeScreen(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: <RouteBase>[
              GoRoute(
                path: Routes.orders,
                builder: (BuildContext context, GoRouterState state) =>
                    const OrdersScreen(),
                routes: <RouteBase>[
                  GoRoute(
                    path: ':orderId',
                    builder: (BuildContext context, GoRouterState state) =>
                        OrderDetailScreen(
                          orderId: state.pathParameters['orderId']!,
                        ),
                  ),
                ],
              ),
            ],
          ),
          StatefulShellBranch(
            routes: <RouteBase>[
              GoRoute(
                path: Routes.earnings,
                builder: (BuildContext context, GoRouterState state) =>
                    const EarningsScreen(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: <RouteBase>[
              GoRoute(
                path: Routes.profile,
                builder: (BuildContext context, GoRouterState state) =>
                    const ProfileScreen(),
                routes: <RouteBase>[
                  // Under حسابي rather than a fifth tab. A driver needs this
                  // rarely and urgently, which argues for it being somewhere
                  // predictable rather than somewhere prominent - and a tab
                  // bar with five items on a 5" screen makes the four they use
                  // every delivery harder to hit.
                  GoRoute(
                    path: 'support',
                    builder: (BuildContext context, GoRouterState state) =>
                        const SupportScreen(),
                  ),
                ],
              ),
            ],
          ),
        ],
      ),
    ],
  );
}
