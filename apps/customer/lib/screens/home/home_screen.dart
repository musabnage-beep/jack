import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../../data/catalog_repository.dart';
import '../../models/branch.dart';
import '../../models/cart.dart';
import '../../models/catalog.dart';
import '../../models/enums.dart';
import '../../state/branch_controller.dart';
import '../../state/cart_controller.dart';
import '../../state/catalog_controller.dart';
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
class _HomeHeader extends StatelessWidget {
  const _HomeHeader();

  @override
  Widget build(BuildContext context) {
    return const Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        _PromoBanner(),
        _CategoryStrip(),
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

    if (categories.isEmpty) return const SizedBox(height: Space.md);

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
/// So the headline is derived. The percentage is the deepest discount actually
/// on the shelf right now, the second line says "منتجات مختارة" rather than
/// "جميع المنتجات", and the products backing the claim are in the offers shelf
/// further down - tappable, priced, and struck through by the server's own
/// `compareAtPrice`. When nothing is discounted the banner is absent rather than
/// empty: a purple card reading "خصم حتى 0%" is worse than no card at all.
///
/// The picture is a photograph, which is what the reference asks for and what
/// this card could not do until the catalogue carried any. It is the deepest
/// discounted product's own photograph rather than the reference's generic
/// still life of a basket: the catalogue is the only source of imagery this app
/// has, and a banner showing the actual bargain is the honest version of one
/// showing a basket of groceries that are not on offer. See [_PromoArt].
class _PromoBanner extends StatelessWidget {
  const _PromoBanner();

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final List<Product> offers = context.watch<ProductListController>().offers;

    // The offers shelf arrives deepest-discount first, so the headline figure
    // is the first product's. A sub-1% rounding - or an empty shelf - leaves
    // the banner out rather than printing "خصم حتى 0%", which the dartdoc above
    // calls worse than no card at all.
    final Product? top = offers.isEmpty ? null : offers.first;
    final int percent = (top?.discountBasisPoints ?? 0) ~/ 100;
    if (top == null || percent < 1) return const SizedBox(height: Space.lg);

    return Padding(
      padding: const EdgeInsets.fromLTRB(
        kScreenPadding,
        Space.lg,
        kScreenPadding,
        0,
      ),
      child: Container(
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(Radii.xl2),
          gradient: LinearGradient(
            begin: AlignmentDirectional.topStart,
            end: AlignmentDirectional.bottomEnd,
            colors: <Color>[colors.primary, colors.secondary],
          ),
        ),
        padding: const EdgeInsets.all(Space.lg),
        // The reference card is 0.369 as tall as it is wide - 217 x 80 px on
        // the board's 228px-wide screen, which on a 390dp phone is 358 x 132.
        // The 165 this used to be came off a thumbnail and read 0.436; scanned
        // pixel runs put the card a fifth shorter than that, and the budget
        // below (16 + 33.6 + 2 + 24 + 8 + 36 + 16) is what lands on it.
        constraints: const BoxConstraints(minHeight: 136),
        child: Row(
          children: <Widget>[
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: <Widget>[
                  Text(
                    'خصم حتى $percent%',
                    style: text.headlineSmall?.copyWith(
                      color: colors.onPrimary,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  const SizedBox(height: Space.xxs),
                  Text(
                    'على منتجات مختارة',
                    style: text.bodyMedium?.copyWith(
                      color: colors.onPrimary.withValues(alpha: 0.9),
                    ),
                  ),
                  const SizedBox(height: Space.sm),
                  // An outlined white pill, which is what the reference draws.
                  // A *filled* white one is the heaviest thing on the card and
                  // pulls the eye off the headline it is supposed to follow.
                  OutlinedButton(
                    onPressed: () => context.push('/products'),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: colors.onPrimary,
                      side: BorderSide(color: colors.onPrimary, width: 1.5),
                      minimumSize: const Size(0, ControlHeight.sm),
                      padding: const EdgeInsets.symmetric(horizontal: Space.lg),
                      shape: const StadiumBorder(),
                    ),
                    child: const Text('تسوق الآن'),
                  ),
                ],
              ),
            ),
            const SizedBox(width: Space.md),
            _PromoArt(product: top),
          ],
        ),
      ),
    );
  }
}

/// The still life on the promotion card: the discounted product's own photo.
///
/// A disc on a translucent white wash. When the deepest-discounted product
/// carries a photograph that is what the disc shows - the honest version of the
/// reference's generic basket, since a banner about an offer should picture the
/// thing on offer. Products with no photo are the common case, so the fallback
/// is the composed emoji basket the card used before: a row of produce over the
/// basket glyph, which needs no asset bundle and renders identically on every
/// device.
///
/// The disc is what lets either sit on a coloured card: a rectangular photo
/// pasted onto the gradient reads as a mistake. There is no ring - the board
/// draws its still life with no outline at all, and a 2px stroke at this size is
/// a second border competing with the card's own rounded edge.
class _PromoArt extends StatelessWidget {
  const _PromoArt({required this.product});

  final Product product;

  /// 38% of the card's width on the board, which against the measured 358dp
  /// card is 136 - but it also has to fit *inside* the card's 16dp padding, so
  /// the binding constraint is the 136-tall card: 136 - 2 * 16 = 104.
  static const double _disc = 104;

  @override
  Widget build(BuildContext context) {
    final Color ink = context.colors.onPrimary;

    return Container(
      width: _disc,
      height: _disc,
      decoration: BoxDecoration(
        color: ink.withValues(alpha: 0.16),
        shape: BoxShape.circle,
      ),
      clipBehavior: Clip.antiAlias,
      child: product.primaryImage == null
          ? const Center(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: <Widget>[
                  // Scaled with the disc. A glyph's line box is about 1.2x its
                  // font size, so the old 30 + 4 + 58 measured ~110 and would
                  // now overflow the 104 circle rather than merely fill it.
                  EmojiGlyph('🥬🍅🥕', size: 24),
                  SizedBox(height: Space.xs),
                  EmojiGlyph('🧺', size: 46),
                ],
              ),
            )
          : ProductImage(
              url: product.primaryImage,
              size: _disc,
              fit: BoxFit.cover,
              borderRadius: BorderRadius.circular(_disc / 2),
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
              return SizedBox(
                width: _kOfferCardWidth,
                child: ProductCard(
                  product: product,
                  locale: locale,
                  art: artFor(categories, product),
                  quantityInCart: basket?.quantityOf(product.id) ?? 0,
                  busy: cart.isPending(product.id),
                  onTap: () => context.push('/product/${product.id}'),
                  onAdd: () => unawaited(cart.add(product.id)),
                ),
              );
            },
          ),
        ),
      ],
    );
  }
}
