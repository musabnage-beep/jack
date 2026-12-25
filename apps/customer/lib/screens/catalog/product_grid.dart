import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../../models/cart.dart';
import '../../models/catalog.dart';
import '../../models/enums.dart';
import '../../state/cart_controller.dart';
import '../../state/catalog_controller.dart';
import '../../state/session_controller.dart';
import '../../theme/colors.dart';
import '../../theme/tokens.dart';
import '../../ui/async_view.dart';
import '../../ui/buttons.dart';
import '../../ui/category_art.dart';
import '../../ui/product_card.dart';
import '../../ui/state_views.dart';

/// A scrolling grid over a [ProductListController], with the next page fetched
/// before the customer reaches the bottom.
///
/// The trigger is 600 logical pixels of remaining scroll rather than
/// `atEdge`: at the edge the customer is already looking at the end of the list,
/// and the spinner they then see is the app admitting it waited too long.
class ProductGrid extends StatefulWidget {
  const ProductGrid({
    required this.controller,
    super.key,
    this.header,
    this.empty,
    this.padding = const EdgeInsets.all(kScreenPadding),
  });

  final ProductListController controller;

  /// Rendered above the first row and scrolled with it, so filters do not eat a
  /// fixed strip of a phone screen.
  final Widget? header;
  final Widget? empty;
  final EdgeInsets padding;

  @override
  State<ProductGrid> createState() => _ProductGridState();
}

class _ProductGridState extends State<ProductGrid> {
  final ScrollController _scroll = ScrollController();

  @override
  void initState() {
    super.initState();
    _scroll.addListener(_onScroll);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      unawaited(widget.controller.loadInitial());
    });
  }

  @override
  void dispose() {
    _scroll
      ..removeListener(_onScroll)
      ..dispose();
    super.dispose();
  }

  void _onScroll() {
    if (!_scroll.hasClients) return;
    final double remaining =
        _scroll.position.maxScrollExtent - _scroll.position.pixels;
    if (remaining < 600) unawaited(widget.controller.loadMore());
  }

  @override
  Widget build(BuildContext context) {
    final ProductListController controller = context
        .watch<ProductListController>();
    final CartController cart = context.watch<CartController>();
    final AppLocale locale = context.select<SessionController, AppLocale>(
      (SessionController session) => session.locale,
    );
    final Cart? basket = cart.value;

    // Built once per build rather than per card: `byId` walks the whole
    // category tree, and doing that inside `itemBuilder` would redo it for
    // every tile of every frame of a scroll.
    final Map<String, Category> categories = context
        .watch<CatalogController>()
        .byId;

    return AsyncView<List<Product>>(
      value: controller.products,
      onRetry: controller.refresh,
      isEmpty: (List<Product> list) => list.isEmpty,
      empty:
          widget.empty ??
          const AppEmptyView(
            title: 'لا توجد منتجات',
            description: 'جرّب تصنيفاً آخر أو ابحث باسم مختلف',
            icon: Icons.search_off_rounded,
          ),
      loading: ProductGridSkeleton(padding: widget.padding),
      builder: (BuildContext context, List<Product> list) => RefreshIndicator(
        onRefresh: controller.refresh,
        child: CustomScrollView(
          controller: _scroll,
          slivers: <Widget>[
            if (widget.header != null) SliverToBoxAdapter(child: widget.header),
            SliverPadding(
              padding: widget.padding,
              sliver: SliverGrid.builder(
                gridDelegate: const ProductGridDelegate(),
                itemCount: list.length,
                itemBuilder: (BuildContext context, int index) {
                  final Product product = list[index];
                  final int inCart = basket?.quantityOf(product.id) ?? 0;
                  return ProductCard(
                    product: product,
                    locale: locale,
                    art: artFor(categories, product),
                    quantityInCart: inCart,
                    busy: cart.isPending(product.id),
                    onTap: () => context.push('/product/${product.id}'),
                    onAdd: () => unawaited(cart.add(product.id)),
                    // Zero removes the line - the server's contract - so one
                    // call covers both "make it two" and "take it out".
                    onRemove: () =>
                        unawaited(cart.setQuantity(product.id, inCart - 1)),
                  );
                },
              ),
            ),
            SliverToBoxAdapter(child: _Footer(controller: controller)),
          ],
        ),
      ),
    );
  }
}

/// What sits under the last row: nothing, a spinner, or a retry for the page
/// that failed. Never an error screen - the products above it are still real.
class _Footer extends StatelessWidget {
  const _Footer({required this.controller});

  final ProductListController controller;

  @override
  Widget build(BuildContext context) {
    if (controller.isLoadingMore) {
      return const Padding(
        padding: EdgeInsets.only(bottom: Space.xl3),
        child: Center(child: CircularProgressIndicator()),
      );
    }

    final Object? error = controller.loadMoreError;
    if (error != null) {
      return Padding(
        padding: const EdgeInsets.fromLTRB(
          kScreenPadding,
          0,
          kScreenPadding,
          Space.xl3,
        ),
        child: AppButton(
          label: 'تعذّر تحميل المزيد - أعد المحاولة',
          variant: AppButtonVariant.outlined,
          icon: Icons.refresh_rounded,
          onPressed: controller.loadMore,
        ),
      );
    }

    if (!controller.hasNext && controller.total > 0) {
      return Padding(
        padding: const EdgeInsets.only(bottom: Space.xl3, top: Space.sm),
        child: Center(
          child: Text(
            '${controller.total} منتج',
            style: Theme.of(
              context,
            ).textTheme.bodySmall?.copyWith(color: context.colors.textTertiary),
          ),
        ),
      );
    }

    return const SizedBox(height: Space.xl3);
  }
}
