import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../../core/money.dart';
import '../../data/catalog_repository.dart';
import '../../models/branch.dart';
import '../../models/cart.dart';
import '../../models/catalog.dart';
import '../../models/enums.dart';
import '../../models/order.dart';
import '../../state/async_value.dart';
import '../../state/branch_controller.dart';
import '../../state/cart_controller.dart';
import '../../state/catalog_controller.dart';
import '../../state/orders_controller.dart';
import '../../state/session_controller.dart';
import '../../theme/colors.dart';
import '../../theme/tokens.dart';
import '../../ui/brand_chrome.dart';
import '../../ui/category_art.dart';
import '../../ui/product_card.dart';
import '../../ui/product_image.dart';
import '../../ui/state_views.dart';
import '../../ui/status_badge.dart';
import '../catalog/product_grid.dart';

/// The shop front.
///
/// Everything above the grid is about one question - *which store am I in?* - and
/// everything below it is that store's shelves. The branch is a button in the app
/// bar rather than a setting buried in the profile, because it changes every
/// price on the screen and the customer needs to see which one is answering.
class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  ProductListController? _controller;
  String? _branchId;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      unawaited(context.read<CatalogController>().load());
      unawaited(context.read<BranchController>().refreshSelected());
      // Feeds the reorder shelf. Idempotent: [OrdersController.loadInitial]
      // returns immediately once a page is in hand, so coming back to the home
      // tab does not refetch the history, and the orders screen - which runs
      // its own filtered controller - is unaffected either way.
      unawaited(context.read<OrdersController>().loadInitial());
    });
  }

  @override
  void dispose() {
    _controller?.dispose();
    super.dispose();
  }

  /// Rebuilt from scratch on a branch change rather than re-queried.
  ///
  /// The pages already loaded were priced by the old store, and appending the
  /// new store's page two to them would produce a grid with two price lists in
  /// it. Disposing is cheaper to reason about than reconciling.
  ProductListController _controllerFor(String branchId) {
    final ProductListController? existing = _controller;
    if (existing != null && _branchId == branchId) return existing;

    existing?.dispose();
    _branchId = branchId;
    return _controller = ProductListController(
      repository: context.read<CatalogRepository>(),
      branchId: branchId,
    );
  }

  @override
  Widget build(BuildContext context) {
    final BranchController branches = context.watch<BranchController>();
    final Branch? branch = branches.selected;

    return Scaffold(
      appBar: JackLocationBar(
        label: branch?.name.ar ?? 'اختر الفرع',
        onTap: () => context.push('/branches'),
        // `isOpenNow` only arrives on the branch *detail* response, so it is
        // null until [BranchController.refreshSelected] has run. Null renders
        // as nothing rather than as "closed" - guessing wrong in that direction
        // tells a customer the shop is shut when it is not.
        actions: branch?.isOpenNow == false
            ? const <Widget>[
                Padding(
                  padding: EdgeInsets.only(left: kScreenPadding),
                  child: Center(
                    child: InfoPill(
                      text: 'مغلق الآن',
                      tone: PillTone.warning,
                      icon: Icons.schedule_rounded,
                    ),
                  ),
                ),
              ]
            : null,
        bottom: const _SearchField(),
      ),
      body: SafeArea(
        child: branch == null
            ? AppEmptyView(
                title: 'اختر فرعاً للبدء',
                description: 'الأسعار والتوفر تختلف من فرع إلى آخر',
                icon: Icons.storefront_outlined,
                action: FilledButton(
                  onPressed: () => context.push('/branches'),
                  child: const Text('اختر الفرع'),
                ),
              )
            : ChangeNotifierProvider<ProductListController>.value(
                value: _controllerFor(branch.id),
                child: ProductGrid(
                  controller: _controllerFor(branch.id),
                  header: const _HomeHeader(),
                ),
              ),
      ),
    );
  }
}

/// Everything above the "all products" grid, in the order the reference pack
/// stacks it: the promotion, the aisles, the offers shelf.
///
/// Two things are stacked in front of that order. The store's terms go first
/// because they are the questions a customer asks before deciding to shop at
/// all - how long, how much, when is delivery free - and the reorder shelf goes
/// above the editorial ones because a returning customer is usually after
/// something they have already bought.
class _HomeHeader extends StatelessWidget {
  const _HomeHeader();

  @override
  Widget build(BuildContext context) {
    return const Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        _StoreFacts(),
        _PromoBanner(),
        _CategoryStrip(),
        _ReorderShelf(),
        _OffersSection(),
        Padding(
          padding: EdgeInsets.fromLTRB(
            kScreenPadding,
            Space.xl,
            kScreenPadding,
            0,
          ),
          // The same component as every other shelf title, rather than a bare
          // [Text] at the default body size: this one was visibly lighter than
          // "الأقسام" and "عروض مميزة" directly above it.
          child: _SectionHeader(title: 'كل المنتجات'),
        ),
      ],
    );
  }
}

/// The search box, under the location row.
///
/// Not a real [TextField]. Typing happens on the search screen, which owns the
/// query, the debounce and the results; a second field here would be a second
/// piece of state saying what the customer is looking for. This is a button
/// wearing a field's clothes, and it says so to a screen reader.
///
/// White on the page's soft tint, with a hairline. The field used to sit on a
/// purple header where its fill alone was enough to separate it; on a light
/// header the two whites are too close and the border is what draws the box.
///
/// The reference draws no magnifier and no outline: a plain white box lifted
/// off the page tint by a shadow, the hint right-aligned, and a scan-frame
/// glyph at the leading (right) end. The glyph is not a second control - the
/// whole box is one button to the search screen - because nothing in this app
/// can scan a barcode: no camera permission is declared, no scanner package is
/// a dependency, and no endpoint looks a product up by one. Drawing it as part
/// of the field rather than as an [IconButton] is what keeps it from being a
/// button that opens nothing.
class _SearchField extends StatelessWidget implements PreferredSizeWidget {
  const _SearchField();

  @override
  Size get preferredSize =>
      const Size.fromHeight(ControlHeight.md + Space.md + Space.xs);

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;

    return Padding(
      padding: const EdgeInsets.fromLTRB(
        kScreenPadding,
        0,
        kScreenPadding,
        Space.md + Space.xs,
      ),
      child: Semantics(
        button: true,
        label: 'ابحث عن منتجات',
        excludeSemantics: true,
        child: Material(
          color: colors.surface,
          borderRadius: Radii.fieldRadius,
          elevation: 1,
          shadowColor: colors.overlay.withValues(alpha: 0.18),
          child: InkWell(
            onTap: () => context.push('/search'),
            borderRadius: Radii.fieldRadius,
            // The bar above this one is pinned left-to-right; the field is not,
            // so it has to say so rather than inherit it. Leading here means
            // the right edge, which is where the reference puts the glyph.
            child: Directionality(
              textDirection: TextDirection.rtl,
              child: SizedBox(
                height: ControlHeight.md,
                child: Row(
                  children: <Widget>[
                    const SizedBox(width: Space.md),
                    Icon(
                      Icons.center_focus_weak_rounded,
                      size: 22,
                      color: colors.textSecondary,
                    ),
                    const SizedBox(width: Space.xl2),
                    Text(
                      'ابحث عن منتجات..',
                      style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                        color: colors.textTertiary,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// A section title with an optional "see all" beside it.
class _SectionHeader extends StatelessWidget {
  const _SectionHeader({required this.title, this.onSeeAll});

  final String title;
  final VoidCallback? onSeeAll;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: <Widget>[
        Expanded(
          child: Text(title, style: Theme.of(context).textTheme.titleSmall),
        ),
        if (onSeeAll != null)
          TextButton(onPressed: onSeeAll, child: const Text('عرض الكل')),
      ],
    );
  }
}

/// "الأقسام": the category row above the grid.
class _CategoryStrip extends StatelessWidget {
  const _CategoryStrip();

  @override
  Widget build(BuildContext context) {
    final CatalogController catalog = context.watch<CatalogController>();
    final AppLocale locale = context.select<SessionController, AppLocale>(
      (SessionController session) => session.locale,
    );
    final List<Category> categories =
        catalog.categories.valueOrNull ?? <Category>[];

    if (categories.isEmpty) {
      // "Still fetching" is not the same as "this store has no aisles". The
      // strip used to collapse to a 12pt gap either way, so the whole page
      // below it jumped down by 112 once the categories landed. Idle counts as
      // fetching: the load is kicked off in a post-frame callback, so there is
      // always one frame of it before the request is even in flight.
      return switch (catalog.categories) {
        AsyncIdle<List<Category>>() ||
        AsyncLoading<List<Category>>() => const _CategoryStripSkeleton(),
        _ => const SizedBox(height: Space.md),
      };
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Padding(
          padding: const EdgeInsets.fromLTRB(
            kScreenPadding,
            Space.lg,
            Space.sm,
            Space.sm,
          ),
          child: _SectionHeader(
            title: 'الأقسام',
            onSeeAll: () => context.go('/categories'),
          ),
        ),
        SizedBox(
          // The chip, the gap, and two lines of `labelSmall` at the Arabic
          // face's line box - which is looser than `fontSize * height`
          // predicts, so this is not 64 + 8 + 2 * 16.8 exactly.
          height: 112,
          child: ListView.separated(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: kScreenPadding),
            itemCount: categories.length,
            separatorBuilder: (_, _) => const SizedBox(width: Space.md),
            itemBuilder: (BuildContext context, int index) {
              final Category category = categories[index];
              final String name = category.name.resolve(locale);
              return SizedBox(
                width: _kCategoryChip,
                child: CategoryTile(
                  category: category,
                  label: name,
                  tileSize: _kCategoryChip,
                  onTap: () => context.push(
                    Uri(
                      path: '/products',
                      queryParameters: <String, String>{
                        'categoryId': category.id,
                        'title': name,
                      },
                    ).toString(),
                  ),
                ),
              );
            },
          ),
        ),
      ],
    );
  }
}

/// The aisle strip before the aisles arrive: the same title, the same row
/// height, grey chips where the art will be.
///
/// Laid out rather than scrollable - it is a placeholder, and six chips are
/// more than any phone shows at once.
class _CategoryStripSkeleton extends StatelessWidget {
  const _CategoryStripSkeleton();

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        const Padding(
          padding: EdgeInsets.fromLTRB(
            kScreenPadding,
            Space.lg,
            Space.sm,
            Space.sm,
          ),
          child: _SectionHeader(title: 'الأقسام'),
        ),
        SizedBox(
          height: 112,
          child: ListView.separated(
            scrollDirection: Axis.horizontal,
            physics: const NeverScrollableScrollPhysics(),
            padding: const EdgeInsets.symmetric(horizontal: kScreenPadding),
            itemCount: 6,
            separatorBuilder: (_, _) => const SizedBox(width: Space.md),
            itemBuilder: (BuildContext context, int index) => const Column(
              children: <Widget>[
                Skeleton(
                  width: _kCategoryChip,
                  height: _kCategoryChip,
                  radius: Radii.lg,
                ),
                SizedBox(height: Space.sm),
                Skeleton(width: 44, height: 10),
              ],
            ),
          ),
        ),
      ],
    );
  }
}

/// The aisle chip on the home strip.
///
/// The strip used to draw 68pt *discs* here, on the reading that the reference
/// put round food icons on the page tint. Measured off the board instead of
/// read off it, that is wrong: the chips are white rounded cards with the art
/// inset, the same object the aisle map uses, and the catalogue's photographs
/// bled to a disc's own edge turned the row into a band of dark pictures with
/// no cards in it. Hence [CategoryTile], which is the shared one.
///
/// 64 against a 390dp phone is the board's 16% of the screen width, and with
/// the list's own `Space.md` separator it lands on the board's pitch too - the
/// 76 this used to be made every gap a card and a half wide.
const double _kCategoryChip = 64;

/// Narrower than a grid cell on purpose: the row should show a card and a half
/// so it reads as scrollable without needing an affordance.
const double _kOfferCardWidth = 176;

/// The reorder tile's thumbnail, and with its padding the shelf's height.
const double _kReorderThumb = 52;

/// Wide enough for a two-line Arabic product name beside the thumbnail, and
/// narrow enough that the second tile is visibly cut off at 390dp.
const double _kReorderTileWidth = 196;

/// How many past purchases the reorder shelf offers.
///
/// Six is two screens' worth of scrolling and no more: this is a shortcut for
/// the things a customer buys every week, not a second copy of the history,
/// which is one tab away and shows every order in full.
const int _kReorderShelfLimit = 6;

/// How many products the offers shelf shows.
///
/// A shelf is an editorial choice, not a dump of everything that qualifies.
/// Five is enough to read as a selection and short enough that the customer
/// reaches the end of it, and "عرض الكل" is there for the rest.
const int _kOfferShelfLimit = 5;

/// The purple promotion the reference pack puts at the top of the shop front.
///
/// The reference prints "خصم 30% على جميع المنتجات". This one does not, for one
/// reason: *nothing in this product can promise a store-wide discount.* There is
/// no promotions endpoint, no campaign entity and no settings key for one, so a
/// flat 30% here would be an advertisement the shop never agreed to honour, and
/// the customer would find that out at the totals line.
///
/// So the card no longer makes a claim at all. It is the brand banner the
/// client supplied - basket, wordmark and the line "كل احتياجاتك .. في مكان
/// واحد" - and the discounts it used to advertise live in the offers shelf
/// further down, where every figure is priced and struck through by the
/// server's own `compareAtPrice` rather than asserted in prose.
///
/// Drawing it was always the second-best option: the composed version had to
/// invent a still life out of emoji because the catalogue was the only imagery
/// this app had, and it could not reproduce the wordmark at all. The artwork
/// is 1200 x 450, so an [AspectRatio] of 2.667 reproduces it exactly - at the
/// measured 358dp card width that is 134 tall, within a dp of the 136 the
/// drawn card was pinned to and of the reference board's own 0.369.
class _PromoBanner extends StatelessWidget {
  const _PromoBanner();

  /// The artwork's own 1200 x 450. Letting the card derive its height from
  /// this is what keeps the basket from being cropped at any screen width.
  static const double _aspect = 1200 / 450;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(
        kScreenPadding,
        Space.lg,
        kScreenPadding,
        0,
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(Radii.xl2),
        child: Material(
          color: context.colors.primary,
          child: InkWell(
            onTap: () => context.push('/products'),
            child: AspectRatio(
              aspectRatio: _aspect,
              child: Image.asset(
                'assets/images/promo_banner.webp',
                fit: BoxFit.cover,
                // The banner is the widest image on the page; decoding it at
                // the full 1200 and letting the GPU downscale costs about four
                // times the memory of decoding it at the size it is drawn.
                cacheWidth:
                    (MediaQuery.sizeOf(context).width *
                            MediaQuery.devicePixelRatioOf(context))
                        .round(),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// "عروض مميزة": the discounted shelf, on the page rather than in a coloured
/// block of its own.
///
/// It used to live inside the promo card. The reference pack draws the two as
/// separate things - a purple banner near the top, and a plain titled shelf
/// lower down - and it is the better arrangement anyway: the cards are white, so
/// a purple surround made every one of them a cut-out.
class _OffersSection extends StatelessWidget {
  const _OffersSection();

  @override
  Widget build(BuildContext context) {
    final ProductListController controller = context
        .watch<ProductListController>();
    final CartController cart = context.watch<CartController>();
    final AppLocale locale = context.select<SessionController, AppLocale>(
      (SessionController session) => session.locale,
    );

    // Cached on the controller against the product list it came from: this
    // section watches the basket too, so it rebuilds on every "+" tap.
    //
    // Every product in here is one the server itself marked down - the list is
    // filtered on `compareAtPrice`, not on anything this screen invented - and
    // it arrives deepest discount first, so the five taken off the front are
    // the five best ones really on the shelf.
    final List<Product> offers = controller.offers;

    if (offers.isEmpty) return const SizedBox.shrink();

    final int shown = math.min(offers.length, _kOfferShelfLimit);

    final Cart? basket = cart.value;
    final Map<String, Category> categories = context
        .watch<CatalogController>()
        .byId;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Padding(
          padding: const EdgeInsets.fromLTRB(
            kScreenPadding,
            Space.xl,
            Space.sm,
            Space.sm,
          ),
          child: _SectionHeader(
            title: 'عروض مميزة',
            onSeeAll: () => context.push('/products'),
          ),
        ),
        SizedBox(
          // Same rule as the grid: a card is its width plus the text block.
          // Every card in here is discounted by definition, so every one of
          // them carries the struck-through compare-at line - the tallest case
          // the budget has to cover.
          height: _kOfferCardWidth + kProductCardTextExtent,
          child: ListView.separated(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: kScreenPadding),
            itemCount: shown,
            separatorBuilder: (_, _) => const SizedBox(width: Space.md),
            itemBuilder: (BuildContext context, int index) {
              final Product product = offers[index];
              final int inCart = basket?.quantityOf(product.id) ?? 0;
              return SizedBox(
                width: _kOfferCardWidth,
                child: ProductCard(
                  product: product,
                  locale: locale,
                  art: artFor(categories, product),
                  quantityInCart: inCart,
                  busy: cart.isPending(product.id),
                  onTap: () => context.push('/product/${product.id}'),
                  onAdd: () => unawaited(cart.add(product.id)),
                  onRemove: () =>
                      unawaited(cart.setQuantity(product.id, inCart - 1)),
                ),
              );
            },
          ),
        ),
      ],
    );
  }
}

/// The store's terms, as a strip under the search field.
///
/// Every figure here was already being parsed off the branch and shown nowhere:
/// the customer only learned the delivery fee at the totals line and the minimum
/// order at the moment checkout refused them. They are the three questions asked
/// before deciding to shop at all, so they are answered before the first shelf.
///
/// Read off [BranchController] rather than passed in, because the branch button
/// in the app bar can change all three without this screen rebuilding from the
/// top.
class _StoreFacts extends StatelessWidget {
  const _StoreFacts();

  @override
  Widget build(BuildContext context) {
    final Branch? branch = context.select<BranchController, Branch?>(
      (BranchController branches) => branches.selected,
    );
    if (branch == null) return const SizedBox.shrink();

    final JackColors colors = context.colors;

    return Padding(
      padding: const EdgeInsets.fromLTRB(
        kScreenPadding,
        Space.lg,
        kScreenPadding,
        0,
      ),
      child: Material(
        color: colors.surface,
        borderRadius: Radii.cardRadius,
        elevation: 1,
        shadowColor: colors.overlay.withValues(alpha: 0.18),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: Space.md),
          child: Row(
            children: <Widget>[
              Expanded(
                child: _Fact(
                  icon: Icons.schedule_rounded,
                  value: 'خلال ${branch.preparationMinutes} د',
                  label: 'وقت التحضير',
                ),
              ),
              const _FactDivider(),
              Expanded(
                child: _Fact(
                  icon: Icons.delivery_dining_rounded,
                  // Zero is a real answer and a good one, so it is words rather
                  // than "0.00 ر.س" - a price of nothing reads as a bug.
                  value: branch.deliveryFee == 0
                      ? 'مجاني'
                      : formatMoney(branch.deliveryFee),
                  label: 'رسوم التوصيل',
                ),
              ),
              const _FactDivider(),
              Expanded(
                child: _Fact(
                  icon: Icons.shopping_basket_outlined,
                  value: branch.minimumOrderAmount == 0
                      ? 'بدون حد'
                      : formatMoney(branch.minimumOrderAmount),
                  label: 'الحد الأدنى',
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// One column of [_StoreFacts]: the glyph, the figure, what the figure is.
class _Fact extends StatelessWidget {
  const _Fact({required this.icon, required this.value, required this.label});

  final IconData icon;
  final String value;
  final String label;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    return Column(
      mainAxisSize: MainAxisSize.min,
      children: <Widget>[
        Icon(icon, size: 20, color: colors.primary),
        const SizedBox(height: Space.xs),
        Text(
          value,
          maxLines: 1,
          textAlign: TextAlign.center,
          style: text.labelMedium?.copyWith(
            color: colors.textPrimary,
            fontWeight: FontWeight.w700,
          ),
        ),
        Text(
          label,
          maxLines: 1,
          textAlign: TextAlign.center,
          style: text.labelSmall?.copyWith(color: colors.textTertiary),
        ),
      ],
    );
  }
}

/// The hairline between two facts. A [VerticalDivider] would need the row to
/// have a height for it to fill, and the row's height is the tallest fact.
class _FactDivider extends StatelessWidget {
  const _FactDivider();

  @override
  Widget build(BuildContext context) =>
      Container(width: 1, height: 32, color: context.colors.divider);
}

/// "اطلب مجدداً": the things this customer has bought before, one tap each.
///
/// A grocery basket is mostly the same basket every week, and finding six staple
/// products again through the aisles is the slowest thing this app asks anyone
/// to do. The history already has them.
///
/// Which purchases, and in what order, is [OrdersController.recentPurchases] -
/// the controller owns the history, and the deduplication rule is worth a test
/// of its own.
class _ReorderShelf extends StatelessWidget {
  const _ReorderShelf();

  @override
  Widget build(BuildContext context) {
    final OrdersController orders = context.watch<OrdersController>();
    final CartController cart = context.watch<CartController>();
    final AppLocale locale = context.select<SessionController, AppLocale>(
      (SessionController session) => session.locale,
    );

    final List<OrderItem> items = orders.recentPurchases(
      limit: _kReorderShelfLimit,
    );
    // No shelf at all for a customer with no history, rather than an empty
    // state: a first-time visitor should not be told they are missing one.
    if (items.isEmpty) return const SizedBox.shrink();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        const Padding(
          padding: EdgeInsets.fromLTRB(
            kScreenPadding,
            Space.xl,
            Space.sm,
            Space.sm,
          ),
          child: _SectionHeader(title: 'اطلب مجدداً'),
        ),
        SizedBox(
          height: _kReorderThumb + Space.sm * 2,
          child: ListView.separated(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: kScreenPadding),
            itemCount: items.length,
            separatorBuilder: (_, _) => const SizedBox(width: Space.md),
            itemBuilder: (BuildContext context, int index) {
              final OrderItem item = items[index];
              return _ReorderTile(
                item: item,
                locale: locale,
                busy: cart.isPending(item.productId),
                onAdd: () => unawaited(cart.add(item.productId)),
              );
            },
          ),
        ),
      ],
    );
  }
}

/// One past purchase, as a single button that puts it back in the basket.
///
/// The `+` is drawn as part of the tile rather than as a control inside it, the
/// same way the search field draws its scan frame. A product card has to carry
/// two actions - open, and add - because its photograph is the thing being
/// browsed; this tile is already the answer to "the usual?", so splitting it
/// into a card that navigates and a button that adds would put a 36pt target
/// inside a 196pt one for no second destination worth reaching.
///
/// That also means there is no ancestor [InkWell] under the spinner: while the
/// request is in flight the tile has no `onTap` at all, so a second impatient
/// tap lands on nothing instead of on whatever was behind it.
class _ReorderTile extends StatelessWidget {
  const _ReorderTile({
    required this.item,
    required this.locale,
    required this.busy,
    required this.onAdd,
  });

  final OrderItem item;
  final AppLocale locale;
  final bool busy;
  final VoidCallback onAdd;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final String name = item.name(locale);

    return SizedBox(
      width: _kReorderTileWidth,
      child: Semantics(
        button: true,
        label: 'أضف $name إلى السلة',
        excludeSemantics: true,
        child: Material(
          color: colors.surface,
          borderRadius: Radii.cardRadius,
          elevation: 1,
          shadowColor: colors.overlay.withValues(alpha: 0.18),
          child: InkWell(
            onTap: busy ? null : onAdd,
            borderRadius: Radii.cardRadius,
            child: Padding(
              padding: const EdgeInsets.all(Space.sm),
              child: Row(
                children: <Widget>[
                  ProductImage(
                    url: item.productImageUrl,
                    size: _kReorderThumb,
                    borderRadius: Radii.fieldRadius,
                  ),
                  const SizedBox(width: Space.sm),
                  Expanded(
                    child: Text(
                      name,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.labelMedium?.copyWith(
                        color: colors.textPrimary,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                  const SizedBox(width: Space.xs),
                  SizedBox.square(
                    dimension: 28,
                    child: busy
                        ? Padding(
                            padding: const EdgeInsets.all(Space.xs),
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: colors.primary,
                            ),
                          )
                        : DecoratedBox(
                            decoration: BoxDecoration(
                              color: colors.primarySurface,
                              shape: BoxShape.circle,
                            ),
                            child: Icon(
                              Icons.add_rounded,
                              size: 18,
                              color: colors.onPrimarySurface,
                            ),
                          ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
