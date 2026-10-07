import 'dart:async';

import '../core/api/api_client.dart';
import '../core/auth/token_store.dart';
import '../core/preferences.dart';
import '../core/realtime/realtime_client.dart';
import '../data/address_repository.dart';
import '../data/auth_repository.dart';
import '../data/cart_repository.dart';
import '../data/catalog_repository.dart';
import '../data/order_repository.dart';
import '../data/payment_repository.dart';
import '../data/tracking_repository.dart';
import '../state/address_controller.dart';
import '../state/branch_controller.dart';
import '../state/cart_controller.dart';
import '../state/catalog_controller.dart';
import '../state/orders_controller.dart';
import '../state/session_controller.dart';
import '../state/settings_controller.dart';
import '../state/tracking_controller.dart';

/// Everything the app owns, built once at launch.
///
/// Assembled by hand rather than through a service locator. There are eleven
/// objects here and one wiring order; a registry would add indirection and a
/// class of runtime "not registered" failures in exchange for nothing.
///
/// The order below is the dependency order, and it matters: [ApiClient] needs
/// somewhere to put tokens before any repository can use it, and the session
/// controller has to exist before the client can be told how to report a lost
/// session to it.
class Dependencies {
  Dependencies._({
    required this.api,
    required this.preferences,
    required this.session,
    required this.branch,
    required this.cart,
    required this.catalog,
    required this.catalogController,
    required this.orders,
    required this.ordersController,
    required this.payments,
    required this.addresses,
    required this.addressController,
    required this.settings,
    required this.realtime,
    required this.tracking,
  });

  static Future<Dependencies> create() async {
    final Preferences preferences = await Preferences.open();
    final ApiClient api = ApiClient(tokens: TokenStore());

    final AuthRepository auth = AuthRepository(api);
    final CatalogRepository catalog = CatalogRepository(api);

    final SessionController session = SessionController(
      api: api,
      auth: auth,
      preferences: preferences,
    );

    // Closes the loop: the client discovers a dead refresh token deep inside a
    // retry, and the only sensible reaction - move the app to signed-out - lives
    // up here. Without this the customer would sit on a screen whose every
    // request 401s.
    api.onSessionLost = session.onSessionLost;

    final OrderRepository orders = OrderRepository(api);
    final AddressRepository addresses = AddressRepository(api);

    // The socket reads the token rather than being handed one, so that a
    // reconnection an hour into a delivery presents the credential the app
    // holds then rather than the one it held at sign-in.
    final SocketIoRealtimeClient realtime = SocketIoRealtimeClient(
      token: () => api.session?.accessToken,
    );

    final Dependencies dependencies = Dependencies._(
      api: api,
      preferences: preferences,
      session: session,
      branch: BranchController(catalog: catalog, preferences: preferences),
      cart: CartController(CartRepository(api)),
      catalog: catalog,
      catalogController: CatalogController(catalog),
      orders: orders,
      ordersController: OrdersController(orders),
      payments: PaymentRepository(api),
      addresses: addresses,
      addressController: AddressController(addresses),
      settings: SettingsController(catalog),
      realtime: realtime,
      tracking: TrackingController(
        repository: TrackingRepository(api),
        realtime: realtime,
      ),
    );

    // A socket is a credential held open, so it follows the session exactly:
    // opened when there is one, and dropped the instant there is not. Leaving
    // it up after a sign-out would keep a room subscription alive for an
    // account that is no longer on this phone.
    session.addListener(dependencies._syncRealtime);

    return dependencies;
  }

  final ApiClient api;
  final Preferences preferences;
  final SessionController session;
  final BranchController branch;
  final CartController cart;

  /// Repositories and the controllers over them are both provided: screens that
  /// own a short-lived query - a product list, one order - build against the
  /// repository directly, while the state that outlives a single screen lives in
  /// the controller.
  final CatalogRepository catalog;
  final CatalogController catalogController;
  final OrderRepository orders;
  final OrdersController ordersController;
  final PaymentRepository payments;
  final AddressRepository addresses;
  final AddressController addressController;

  /// The store's public configuration - most importantly, which payment
  /// methods the checkout screen is allowed to offer.
  final SettingsController settings;

  /// The live channel, and the one screen that uses it.
  ///
  /// One tracking controller rather than one per screen: only an order's detail
  /// view watches a driver, only one of those is ever on top, and a second
  /// controller would mean a second room subscription for the same order.
  final SocketIoRealtimeClient realtime;
  final TrackingController tracking;

  /// Whether the socket is currently meant to be up, so that a session
  /// notification about something else - a locale change, a refreshed profile -
  /// does not tear down and rebuild a working connection.
  bool _realtimeWanted = false;

  void _syncRealtime() {
    final bool wanted = session.isSignedIn && api.session != null;
    if (wanted == _realtimeWanted) return;
    _realtimeWanted = wanted;

    if (wanted) {
      unawaited(realtime.connect());
      return;
    }
    // Order first: the room is left while there is still a socket to leave it
    // on, rather than abandoned for the server to reap.
    unawaited(tracking.stop().then((_) => realtime.disconnect()));
  }

  /// Resolves the launch state before the first frame past the splash.
  ///
  /// Session, branches and store settings are fetched together rather than in
  /// sequence: none needs the others, and serialising them would add whole
  /// round trips to the cold start for no reason.
  Future<void> bootstrap() async {
    await Future.wait<void>(<Future<void>>[
      session.bootstrap(),
      branch.bootstrap(),
      settings.bootstrap(),
    ]);
    await cart.setBranch(branch.branchId);
  }

  void dispose() {
    session.removeListener(_syncRealtime);
    tracking.dispose();
    unawaited(realtime.close());
    session.dispose();
    branch.dispose();
    cart.dispose();
    catalogController.dispose();
    ordersController.dispose();
    addressController.dispose();
    settings.dispose();
    api.close();
  }
}
