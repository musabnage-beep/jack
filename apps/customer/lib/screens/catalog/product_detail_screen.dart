import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../../core/api/api_exception.dart';
import '../../core/labels.dart';
import '../../data/catalog_repository.dart';
import '../../models/catalog.dart';
import '../../models/enums.dart';
import '../../state/async_value.dart';
import '../../state/branch_controller.dart';
import '../../state/cart_controller.dart';
import '../../state/session_controller.dart';
import '../../theme/colors.dart';
import '../../theme/tokens.dart';
import '../../ui/async_view.dart';
import '../../ui/buttons.dart';
import '../../ui/price_text.dart';
import '../../ui/product_image.dart';
import '../../ui/quantity_stepper.dart';
import '../../ui/state_views.dart';

/// One product, at the selected branch.
///
/// Refetched on open rather than passed in from the grid the customer tapped.
/// The grid's copy is a list projection with no description and, more to the
/// point, a price that was true when that page was fetched. This screen is where
/// someone decides to spend money, so it asks again.
class ProductDetailScreen extends StatefulWidget {
  const ProductDetailScreen({required this.productId, super.key});

  final String productId;

  @override
  State<ProductDetailScreen> createState() => _ProductDetailScreenState();
}

class _ProductDetailScreenState extends State<ProductDetailScreen> {
  AsyncValue<Product> _product = const AsyncValue<Product>.idle();
  int _imageIndex = 0;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => unawaited(_load()));
  }

  Future<void> _load() async {
    final String? branchId = context.read<BranchController>().branchId;
    if (branchId == null) return;

    setState(() => _product = _product.toBusy());
    try {
      final Product product = await context.read<CatalogRepository>().product(
        widget.productId,
        branchId: branchId,
      );
      if (!mounted) return;
      setState(() => _product = AsyncValue<Product>.data(product));
    } on ApiException catch (error) {
      if (!mounted) return;
      setState(() => _product = AsyncValue<Product>.failure(error));
    }
  }

  @override
  Widget build(BuildContext context) {
    final AppLocale locale = context.select<SessionController, AppLocale>(
      (SessionController session) => session.locale,
    );

    return Scaffold(
      appBar: AppBar(title: const Text('تفاصيل المنتج')),
      body: SafeArea(
        child: AsyncView<Product>(
          value: _product,
          onRetry: _load,
          builder: (BuildContext context, Product product) => _Body(
            product: product,
            locale: locale,
            imageIndex: _imageIndex,
            onImage: (int index) => setState(() => _imageIndex = index),
          ),
        ),
      ),
      bottomNavigationBar: switch (_product) {
        AsyncData<Product>(value: final Product product) ||
        AsyncRefreshing<Product>(
          value: final Product product,
        ) => _AddBar(product: product),
        _ => null,
      },
    );
  }
}

class _Body extends StatelessWidget {
  const _Body({
    required this.product,
    required this.locale,
    required this.imageIndex,
    required this.onImage,
  });

  final Product product;
  final AppLocale locale;
  final int imageIndex;
  final void Function(int index) onImage;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final String? description = product.description?.resolve(locale);

    return ListView(
      padding: const EdgeInsets.only(bottom: Space.xl2),
      children: <Widget>[
        _Gallery(images: product.images, index: imageIndex, onChanged: onImage),
        Padding(
          padding: const EdgeInsets.all(kScreenPadding),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Text(product.name.resolve(locale), style: text.headlineSmall),
              const SizedBox(height: Space.sm),
              Row(
                children: <Widget>[
                  Text(
                    'يُباع بـ${product.unit.label}',
                    style: text.bodySmall?.copyWith(
                      color: colors.textSecondary,
                    ),
                  ),
                  const SizedBox(width: Space.md),
                  Text(
                    product.sku,
                    style: text.bodySmall?.copyWith(color: colors.textTertiary),
                  ),
                ],
              ),
              const SizedBox(height: Space.lg),
              Row(
                crossAxisAlignment: CrossAxisAlignment.center,
                children: <Widget>[
                  PriceText(
                    product.price,
                    style: text.headlineSmall,
                    color: colors.primary,
                  ),
                  if (product.isDiscounted) ...<Widget>[
                    const SizedBox(width: Space.md),
                    ComparePriceText(product.compareAtPrice!),
                    const SizedBox(width: Space.sm),
                    DiscountBadge(product.discountBasisPoints),
                  ],
                ],
              ),
              const SizedBox(height: Space.lg),
              if (!product.isPurchasable)
                const AppNotice(
                  text: 'هذا المنتج غير متوفر حالياً في هذا الفرع',
                  tone: NoticeTone.warning,
                  icon: Icons.inventory_2_outlined,
                ),
              if (description != null && description.isNotEmpty) ...<Widget>[
                const SizedBox(height: Space.lg),
                Text('الوصف', style: text.titleSmall),
                const SizedBox(height: Space.sm),
                Text(
                  description,
                  style: text.bodyMedium?.copyWith(
                    color: colors.textSecondary,
                    height: 1.7,
                  ),
                ),
              ],
            ],
          ),
        ),
      ],
    );
  }
}

class _Gallery extends StatelessWidget {
  const _Gallery({
    required this.images,
    required this.index,
    required this.onChanged,
  });

  final List<String> images;
  final int index;
  final void Function(int index) onChanged;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;

    if (images.length <= 1) {
      return AspectRatio(
        aspectRatio: 1.2,
        child: ProductImage(
          url: images.isEmpty ? null : images.first,
          borderRadius: BorderRadius.zero,
        ),
      );
    }

    return Column(
      children: <Widget>[
        AspectRatio(
          aspectRatio: 1.2,
          child: PageView.builder(
            onPageChanged: onChanged,
            itemCount: images.length,
            itemBuilder: (BuildContext context, int i) =>
                ProductImage(url: images[i], borderRadius: BorderRadius.zero),
          ),
        ),
        const SizedBox(height: Space.md),
        Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: <Widget>[
            for (int i = 0; i < images.length; i++)
              Container(
                width: i == index ? 18 : 6,
                height: 6,
                margin: const EdgeInsets.symmetric(horizontal: 3),
                decoration: BoxDecoration(
                  color: i == index ? colors.primary : colors.border,
                  borderRadius: BorderRadius.circular(Radii.pill),
                ),
              ),
          ],
        ),
      ],
    );
  }
}

/// The pinned buy bar.
///
/// It shows a stepper once the product is in the basket instead of an "add"
/// button that keeps adding. Reaching this screen to change a quantity you
/// already chose is common, and a second "add" that silently increments is how
/// people end up with four of something.
class _AddBar extends StatelessWidget {
  const _AddBar({required this.product});

  final Product product;

  @override
  Widget build(BuildContext context) {
    final CartController cart = context.watch<CartController>();
    final JackColors colors = context.colors;
    final int quantity = cart.value?.quantityOf(product.id) ?? 0;
    final bool busy = cart.isPending(product.id);

    return Container(
      padding: EdgeInsets.fromLTRB(
        kScreenPadding,
        Space.md,
        kScreenPadding,
        Space.md + MediaQuery.viewPaddingOf(context).bottom,
      ),
      decoration: BoxDecoration(
        color: colors.surface,
        border: Border(top: BorderSide(color: colors.border)),
      ),
      child: quantity > 0
          ? Row(
              children: <Widget>[
                QuantityStepper(
                  quantity: quantity,
                  step: product.stepQuantity,
                  unit: product.unit,
                  busy: busy,
                  onChanged: (int next) =>
                      unawaited(cart.setQuantity(product.id, next)),
                ),
                const SizedBox(width: Space.lg),
                Expanded(
                  child: AppButton(
                    label: 'عرض السلة',
                    icon: Icons.shopping_cart_outlined,
                    onPressed: () async => context.go('/cart'),
                  ),
                ),
              ],
            )
          : AppButton(
              label: product.isPurchasable ? 'أضف إلى السلة' : 'غير متوفر',
              icon: product.isPurchasable
                  ? Icons.add_shopping_cart_rounded
                  : null,
              onPressed: product.isPurchasable && !busy
                  ? () => cart.add(product.id)
                  : null,
            ),
    );
  }
}
