import 'package:flutter/material.dart';

import '../models/catalog.dart';
import '../models/enums.dart';
import '../theme/colors.dart';
import '../theme/tokens.dart';
import 'price_text.dart';
import 'product_image.dart';

/// A product in a grid.
///
/// The add button is always present, even when the product cannot be bought. A
/// card that silently loses its button when a shelf runs out reads as a
/// rendering glitch; a disabled button with "غير متوفر" across the image reads as
/// the shop being out of tomatoes, which is what actually happened.
class ProductCard extends StatelessWidget {
  const ProductCard({
    required this.product,
    required this.locale,
    required this.onTap,
    required this.onAdd,
    super.key,
    this.quantityInCart = 0,
    this.busy = false,
  });

  final Product product;
  final AppLocale locale;
  final VoidCallback onTap;
  final VoidCallback onAdd;

  /// How many are already in the basket, so the button can say so instead of
  /// pretending each tap is the first.
  final int quantityInCart;
  final bool busy;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final bool available = product.isPurchasable;

    return Material(
      color: colors.surface,
      borderRadius: Radii.cardRadius,
      child: InkWell(
        onTap: onTap,
        borderRadius: Radii.cardRadius,
        child: Container(
          decoration: BoxDecoration(
            borderRadius: Radii.cardRadius,
            border: Border.all(color: colors.border),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              AspectRatio(
                aspectRatio: 1,
                child: Stack(
                  fit: StackFit.expand,
                  children: <Widget>[
                    ProductImage(
                      url: product.primaryImage,
                      borderRadius: const BorderRadius.vertical(
                        top: Radius.circular(Radii.lg),
                      ),
                    ),
                    if (!available)
                      DecoratedBox(
                        decoration: BoxDecoration(
                          color: colors.surface.withValues(alpha: 0.72),
                          borderRadius: const BorderRadius.vertical(
                            top: Radius.circular(Radii.lg),
                          ),
                        ),
                        child: Center(
                          child: Text(
                            'غير متوفر',
                            style: text.labelLarge?.copyWith(
                              color: colors.textSecondary,
                            ),
                          ),
                        ),
                      ),
                    if (product.isDiscounted && available)
                      PositionedDirectional(
                        top: Space.sm,
                        start: Space.sm,
                        child: DiscountBadge(product.discountBasisPoints),
                      ),
                  ],
                ),
              ),
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.all(Space.md),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Text(
                        product.name.resolve(locale),
                        style: text.bodyMedium,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                      ),
                      const Spacer(),
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.end,
                        children: <Widget>[
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: <Widget>[
                                if (product.isDiscounted)
                                  ComparePriceText(product.compareAtPrice!),
                                PriceText(
                                  product.price,
                                  style: text.titleSmall,
                                  color: colors.primary,
                                ),
                              ],
                            ),
                          ),
                          _AddButton(
                            enabled: available,
                            busy: busy,
                            quantity: quantityInCart,
                            onPressed: onAdd,
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _AddButton extends StatelessWidget {
  const _AddButton({
    required this.enabled,
    required this.busy,
    required this.quantity,
    required this.onPressed,
  });

  final bool enabled;
  final bool busy;
  final int quantity;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final bool active = enabled && !busy;
    final bool inCart = quantity > 0;

    return Semantics(
      button: true,
      enabled: active,
      label: inCart ? 'في السلة: $quantity' : 'أضف إلى السلة',
      child: SizedBox(
        height: kMinTouchTarget - 8,
        child: Material(
          color: active
              ? (inCart ? colors.primary : colors.primarySurface)
              : colors.surfaceMuted,
          borderRadius: BorderRadius.circular(Radii.md),
          child: InkWell(
            onTap: active ? onPressed : null,
            borderRadius: BorderRadius.circular(Radii.md),
            child: Padding(
              padding: EdgeInsets.symmetric(
                horizontal: inCart ? Space.sm : Space.md,
              ),
              child: Center(
                child: busy
                    ? const SizedBox.square(
                        dimension: 16,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : Row(
                        mainAxisSize: MainAxisSize.min,
                        children: <Widget>[
                          Icon(
                            Icons.add_rounded,
                            size: 20,
                            color: !active
                                ? colors.textDisabled
                                : inCart
                                ? colors.onPrimary
                                : colors.primary,
                          ),
                          if (inCart) ...<Widget>[
                            const SizedBox(width: Space.xxs),
                            Text(
                              '$quantity',
                              style: Theme.of(context).textTheme.labelMedium
                                  ?.copyWith(color: colors.onPrimary),
                            ),
                          ],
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

/// The grid every product listing uses, so a card is the same size on the home
/// screen, in a category and in a search result.
class ProductGridDelegate extends SliverGridDelegateWithMaxCrossAxisExtent {
  const ProductGridDelegate()
    : super(
        maxCrossAxisExtent: 220,
        mainAxisExtent: 268,
        crossAxisSpacing: Space.md,
        mainAxisSpacing: Space.md,
      );
}
