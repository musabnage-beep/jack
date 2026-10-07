import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../models/address.dart';
import '../models/order.dart';
import '../screens/address/address_form_screen.dart';
import '../screens/address/addresses_screen.dart';
import '../screens/auth/login_screen.dart';
import '../screens/auth/profile_setup_screen.dart';
import '../screens/auth/verify_screen.dart';
import '../screens/branch/branch_picker_screen.dart';
import '../screens/cart/cart_screen.dart';
import '../screens/catalog/categories_screen.dart';
import '../screens/catalog/product_detail_screen.dart';
import '../screens/catalog/product_list_screen.dart';
import '../screens/checkout/checkout_screen.dart';
import '../screens/checkout/order_placed_screen.dart';
import '../screens/checkout/payment_screen.dart';
import '../screens/home/home_screen.dart';
import '../screens/orders/order_detail_screen.dart';
import '../screens/orders/orders_screen.dart';
import '../screens/profile/profile_screen.dart';
import '../screens/splash_screen.dart';
import '../state/branch_controller.dart';
import '../state/session_controller.dart';
import 'shell.dart';

/// The screens a customer may see before they have an account.
///
/// Named rather than inlined because the redirect has to answer two different
/// questions about them - "is this reachable while signed out?" and "is this
/// somewhere a signed-in customer should be bounced away from?" - and the two
/// answers must never drift apart.
const Set<String> _gateRoutes = <String>{
  '/splash',
  '/login',
  '/verify',
  '/profile-setup',
};

/// The app's one router.
///
/// Access control lives in a single [GoRouter.redirect] rather than in each
/// screen's `initState`. A per-screen check runs *after* the screen has been
/// built, which means a route that forgets one shows a real, broken frame; here
/// there is exactly one place to forget, and forgetting it is visible.
///
/// The guard reads two pieces of state, and the order between them matters. A
/// customer with a valid token but no branch cannot be sent to the home screen:
/// every product on it is priced by a branch, so the screen would have nothing
/// true to render.
GoRouter buildRouter({
  required SessionController session,
  required BranchController branch,
  required GlobalKey<NavigatorState> rootNavigatorKey,
}) {
  String? redirect(BuildContext context, GoRouterState state) {
    final String path = state.matchedLocation;

    switch (session.status) {
      case SessionStatus.unknown:
        // Bootstrap has not answered yet. Anywhere else would be a screen built
        // on a session that may turn out not to exist.
        return path == '/splash' ? null : '/splash';

      case SessionStatus.anonymous:
        if (path == '/login') return null;
        // `/verify` carries the phone and the server's expiry in `extra`, which
        // a cold deep link cannot supply. Without them the countdown would be a
        // guess and "resend" would address nothing.
        if (path == '/verify') {
          return state.extra is OtpArguments ? null : '/login';
        }
        return '/login';

      case SessionStatus.needsProfile:
        // A valid token with no name on it. Signing this customer out would
        // throw away a session they just proved; letting them through would put
        // an anonymous name on an order.
        return path == '/profile-setup' ? null : '/profile-setup';

      case SessionStatus.authenticated:
        if (!branch.hasBranch) {
          return path == '/branches' ? null : '/branches';
        }
        return _gateRoutes.contains(path) ? '/' : null;
    }
  }

  return GoRouter(
    navigatorKey: rootNavigatorKey,
    initialLocation: '/splash',
    // Both controllers can move the customer between route families - a lost
    // session, a branch chosen or cleared - so a change in either has to
    // re-run the guard.
    refreshListenable: Listenable.merge(<Listenable>[session, branch]),
    redirect: redirect,
    routes: <RouteBase>[
      GoRoute(path: '/splash', builder: (_, _) => const SplashScreen()),
      GoRoute(path: '/login', builder: (_, _) => const LoginScreen()),
      GoRoute(
        path: '/verify',
        builder: (BuildContext context, GoRouterState state) =>
            VerifyScreen(arguments: state.extra! as OtpArguments),
      ),
      GoRoute(
        path: '/profile-setup',
        builder: (_, _) => const ProfileSetupScreen(),
      ),
      GoRoute(
        path: '/branches',
        builder: (_, _) => BranchPickerScreen(canPop: branch.hasBranch),
      ),

      StatefulShellRoute.indexedStack(
        builder:
            (
              BuildContext context,
              GoRouterState state,
              StatefulNavigationShell navigationShell,
            ) => AppShell(navigationShell: navigationShell),
        branches: <StatefulShellBranch>[
          StatefulShellBranch(
            routes: <RouteBase>[
              GoRoute(path: '/', builder: (_, _) => const HomeScreen()),
            ],
          ),
          StatefulShellBranch(
            routes: <RouteBase>[
              GoRoute(
                path: '/categories',
                builder: (_, _) => const CategoriesScreen(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: <RouteBase>[
              GoRoute(path: '/cart', builder: (_, _) => const CartScreen()),
            ],
          ),
          StatefulShellBranch(
            routes: <RouteBase>[
              GoRoute(
                path: '/orders',
                builder: (_, _) => const OrdersScreen(),
                routes: <RouteBase>[
                  // Full-screen, above the tab bar: tracking an order is a
                  // destination, not a tab, and the timeline needs the height.
                  GoRoute(
                    path: ':orderId',
                    parentNavigatorKey: rootNavigatorKey,
                    builder: (BuildContext context, GoRouterState state) =>
                        OrderDetailScreen(
                          orderId: state.pathParameters['orderId']!,
                        ),
                    routes: <RouteBase>[
                      GoRoute(
                        path: 'pay',
                        parentNavigatorKey: rootNavigatorKey,
                        builder: (BuildContext context, GoRouterState state) =>
                            PaymentScreen(
                              orderId: state.pathParameters['orderId']!,
                            ),
                      ),
                      GoRoute(
                        path: 'placed',
                        parentNavigatorKey: rootNavigatorKey,
                        builder: (BuildContext context, GoRouterState state) =>
                            OrderPlacedScreen(
                              orderId: state.pathParameters['orderId']!,
                              order: state.extra is Order
                                  ? state.extra! as Order
                                  : null,
                            ),
                      ),
                    ],
                  ),
                ],
              ),
            ],
          ),
          StatefulShellBranch(
            routes: <RouteBase>[
              GoRoute(
                path: '/profile',
                builder: (_, _) => const ProfileScreen(),
              ),
            ],
          ),
        ],
      ),

      GoRoute(
        path: '/product/:productId',
        builder: (BuildContext context, GoRouterState state) =>
            ProductDetailScreen(productId: state.pathParameters['productId']!),
      ),
      GoRoute(
        path: '/products',
        builder: (BuildContext context, GoRouterState state) =>
            ProductListScreen(
              categoryId: state.uri.queryParameters['categoryId'],
              title: state.uri.queryParameters['title'],
            ),
      ),
      GoRoute(
        path: '/search',
        builder: (_, _) => const ProductListScreen(autofocusSearch: true),
      ),
      GoRoute(path: '/checkout', builder: (_, _) => const CheckoutScreen()),
      GoRoute(
        path: '/addresses',
        builder: (BuildContext context, GoRouterState state) => AddressesScreen(
          selecting: state.uri.queryParameters['selecting'] == '1',
        ),
        routes: <RouteBase>[
          GoRoute(
            path: 'edit',
            parentNavigatorKey: rootNavigatorKey,
            // Null `extra` is the "new address" case, not a missing argument.
            builder: (BuildContext context, GoRouterState state) =>
                AddressFormScreen(
                  address: state.extra is Address
                      ? state.extra! as Address
                      : null,
                ),
          ),
        ],
      ),
    ],
    errorBuilder: (BuildContext context, GoRouterState state) => Scaffold(
      appBar: AppBar(title: const Text('صفحة غير موجودة')),
      body: Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: <Widget>[
              const Icon(Icons.explore_off_outlined, size: 48),
              const SizedBox(height: 16),
              const Text('لم نتمكن من فتح هذه الصفحة'),
              const SizedBox(height: 16),
              FilledButton(
                onPressed: () => context.go('/'),
                child: const Text('العودة للرئيسية'),
              ),
            ],
          ),
        ),
      ),
    ),
  );
}
