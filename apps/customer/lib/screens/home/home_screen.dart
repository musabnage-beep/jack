import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../../core/money.dart';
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
      appBar: BrandAppBar(
        title: _BranchTitle(branch: branch),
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

/// The branch button in the app bar: which store, and whether it is open.
///
/// `isOpenNow` only arrives on the branch *detail* response, so it is null until
/// [BranchController.refreshSelected] has run. Null renders as nothing rather
/// than as "closed" - guessing wrong in that direction tells a customer the shop
/// is shut when it is not.
class _BranchTitle extends StatelessWidget {
  const _BranchTitle({required this.branch});

  final Branch? branch;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final Branch? current = branch;

    return InkWell(
      onTap: () => context.push('/branches'),
      borderRadius: BorderRadius.circular(Radii.md),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: Space.xs),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: <Widget>[
            // On the purple header every part of this control is white: a
            // primary-coloured pin would be purple on purple.
            Icon(Icons.location_on_rounded, size: 20, color: colors.onPrimary),
            const SizedBox(width: Space.xs),
            Flexible(
              child: Text(
                current?.name.ar ?? 'اختر الفرع',
                style: text.titleSmall?.copyWith(color: colors.onPrimary),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
            ),
            Icon(
              Icons.expand_more_rounded,
              size: 20,
              color: colors.onPrimary.withValues(alpha: 0.85),
            ),
            if (current?.isOpenNow == false) ...<Widget>[
              const SizedBox(width: Space.sm),
              const InfoPill(
                text: 'مغلق الآن',
                tone: PillTone.warning,
                icon: Icons.schedule_rounded,
              ),
            ],
          ],
        ),
      ),
    );
  }
}

/// Everything above the "all products" grid: search, categories, offers.
class _HomeHeader extends StatelessWidget {
  const _HomeHeader();

  @override
  Widget build(BuildContext context) {
    return const Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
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

/// The search box, sitting on the purple header.
///
/// Not a real [TextField]. Typing happens on the search screen, which owns the
/// query, the debounce and the results; a second field here would be a second
/// piece of state saying what the customer is looking for. This is a button
/// wearing a field's clothes, and it says so to a screen reader.
///
/// White-filled and borderless rather than the app's usual muted grey with a
/// hairline: against the brand purple the fill alone separates the field from
/// the header, and an outline on top of that contrast is noise.
///
/// The reference design puts a barcode-scan button at the far end of it. There
/// is none here, because nothing in this app can scan one - no camera
/// permission is declared, no scanner package is a dependency, and no endpoint
/// looks a product up by barcode. A button that opens nothing is worse than an
/// absent one.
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
          child: InkWell(
            onTap: () => context.push('/search'),
            borderRadius: Radii.fieldRadius,
            child: Container(
              height: ControlHeight.md,
              padding: const EdgeInsets.symmetric(horizontal: Space.md),
              alignment: AlignmentDirectional.centerStart,
              child: Row(
                children: <Widget>[
                  Icon(
                    Icons.search_rounded,
                    size: 20,
                    color: colors.textTertiary,
                  ),
                  const SizedBox(width: Space.sm),
                  Text(
                    'ابحث عن منتجات...',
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
    );
  }
}

/// A section title with an optional "see all" beside it.
class _SectionHeader extends StatelessWidget {
  const _SectionHeader({
    required this.title,
    this.onSeeAll,
    this.onDark = false,
  });

  final String title;
  final VoidCallback? onSeeAll;
  final bool onDark;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;

    return Row(
      children: <Widget>[
        Expanded(
          child: Text(
            title,
            style: Theme.of(context).textTheme.titleSmall?.copyWith(
              color: onDark ? colors.onPrimary : colors.textPrimary,
            ),
          ),
        ),
        if (onSeeAll != null)
          TextButton(
            onPressed: onSeeAll,
            style: onDark
                ? TextButton.styleFrom(foregroundColor: colors.onPrimary)
                : null,
            child: const Text('عرض الكل'),
          ),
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
          // The 64pt disc, the gap, and two lines of `labelSmall` at the
          // Arabic face's line box - which is looser than `fontSize * height`
          // predicts, so this is not 64 + 4 + 2 * 16.8.
          height: 118,
          child: ListView.separated(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: kScreenPadding),
            itemCount: categories.length,
            separatorBuilder: (_, _) => const SizedBox(width: Space.md),
            itemBuilder: (BuildContext context, int index) =>
                _CategoryTile(category: categories[index], locale: locale),
          ),
        ),
      ],
    );
  }
}

class _CategoryTile extends StatelessWidget {
  const _CategoryTile({required this.category, required this.locale});

  final Category category;
  final AppLocale locale;

  @override
  Widget build(BuildContext context) {
    final String name = category.name.resolve(locale);

    return SizedBox(
      width: 76,
      child: InkWell(
        onTap: () => context.push(
          Uri(
            path: '/products',
            queryParameters: <String, String>{
              'categoryId': category.id,
              'title': name,
            },
          ).toString(),
        ),
        borderRadius: BorderRadius.circular(Radii.md),
        child: Column(
          children: <Widget>[
            CategoryThumb(category: category, size: 64),
            const SizedBox(height: Space.xs),
            Text(
              name,
              style: Theme.of(context).textTheme.labelSmall,
              textAlign: TextAlign.center,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
            ),
          ],
        ),
      ),
    );
  }
}

/// Narrower than a grid cell on purpose: the row should show a card and a half
/// so it reads as scrollable without needing an affordance.
const double _kOfferCardWidth = 176;

/// "عروض مميزة": the purple block at the top of the shop front.
///
/// The reference design puts two things here - a purple promo banner reading
/// "خصم 30% على جميع المنتجات", and a row of discounted products under it. They
/// are one component here, for one reason: *nothing in this product can promise
/// a store-wide discount.* There is no promotions endpoint, no campaign entity
/// and no settings key for one, so a banner printing a flat 30% would be an
/// advertisement the shop never agreed to honour, and the customer would find
/// that out at the totals line.
///
/// So the headline is derived instead. The percentage is the deepest discount
/// actually on the shelf right now, the wording says "منتجات مختارة" rather than
/// "جميع المنتجات", and the products backing the claim are inside the same card
/// - tappable, priced, and struck through by the server's own `compareAtPrice`.
/// When nothing is discounted the section is absent rather than empty: a purple
/// card reading "خصم حتى 0%" is worse than no card at all.
class _OffersSection extends StatelessWidget {
  const _OffersSection();

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final ProductListController controller = context
        .watch<ProductListController>();
    final CartController cart = context.watch<CartController>();
    final AppLocale locale = context.select<SessionController, AppLocale>(
      (SessionController session) => session.locale,
    );

    // Cached on the controller against the product list it came from: this
    // section watches the basket too, so it rebuilds on every "+" tap.
    final List<Product> offers = controller.offers;

    if (offers.isEmpty) return const SizedBox.shrink();

    final Cart? basket = cart.value;
    final int best = offers.first.discountBasisPoints;

    return Padding(
      padding: const EdgeInsets.fromLTRB(
        kScreenPadding,
        Space.xl,
        kScreenPadding,
        0,
      ),
      child: Container(
        decoration: BoxDecoration(
          borderRadius: Radii.cardRadius,
          gradient: LinearGradient(
            begin: AlignmentDirectional.topStart,
            end: AlignmentDirectional.bottomEnd,
            colors: <Color>[colors.primary, colors.secondary],
          ),
        ),
        padding: const EdgeInsets.only(bottom: Space.lg),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            const Padding(
              padding: EdgeInsets.fromLTRB(Space.lg, Space.md, Space.lg, 0),
              child: _SectionHeader(title: 'عروض مميزة', onDark: true),
            ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: Space.lg),
              child: Text(
                'خصم حتى ${formatBasisPoints(best)} على منتجات مختارة',
                style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                  color: colors.onPrimary.withValues(alpha: 0.9),
                ),
              ),
            ),
            const SizedBox(height: Space.md),
            SizedBox(
              // Same rule as the grid: a card is its width plus the text block.
              // Every card in here is discounted by definition, so every one of
              // them carries the struck-through compare-at line - the tallest
              // case the budget has to cover.
              height: _kOfferCardWidth + kProductCardTextExtent,
              child: ListView.separated(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.symmetric(horizontal: Space.lg),
                itemCount: offers.length,
                separatorBuilder: (_, _) => const SizedBox(width: Space.md),
                itemBuilder: (BuildContext context, int index) {
                  final Product product = offers[index];
                  return SizedBox(
                    width: _kOfferCardWidth,
                    child: ProductCard(
                      product: product,
                      locale: locale,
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
        ),
      ),
    );
  }
}
