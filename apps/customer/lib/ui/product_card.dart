import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';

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
      // A card now sits on a soft page rather than on white, so it is allowed a
      // shadow. One elevation step, not two: the grid is a field of cards and a
      // deep shadow on every one of them turns into grey haze.
      elevation: 1,
      shadowColor: colors.textPrimary.withValues(alpha: 0.30),
      surfaceTintColor: Colors.transparent,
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

/// Vertical space a [ProductCard] needs *below* its image.
///
/// The card is a square image stacked on a text block, so its height is
/// `width + this` - not a constant. It used to be pinned at a flat 268, which
/// silently assumed one particular cell width; on this project's own reference
/// phone (411dp wide, two columns of 184) every card overflowed, by 3.7px plain
/// and 15px discounted. Widget tests could never catch it: the font `flutter
/// test` ships gives every glyph a full em, so text there measures nothing like
/// text on a device.
///
/// Budget, at the default text scale: `Space.md` padding top and bottom, two
/// lines of `bodyMedium` for the name (it is `maxLines: 2`), and the price
/// column - a struck-through `bodySmall` over a `titleSmall` - which is taller
/// than the 40px add button beside it. Measured on device rather than summed
/// from the tokens, because the Arabic face's line box is a few px looser than
/// `fontSize * height` predicts.
///
/// A name that fits on one line just leaves more room for the `Spacer`, which
/// is what it is there for.
const double kProductCardTextExtent = 124;

/// The grid every product listing uses, so a card is the same size on the home
/// screen, in a category and in a search result.
///
/// Not [SliverGridDelegateWithMaxCrossAxisExtent]: that can only derive a tile's
/// height from its width by a *ratio*, and this card needs width plus a
/// constant.
class ProductGridDelegate extends SliverGridDelegate {
  const ProductGridDelegate();

  static const double _maxCrossAxisExtent = 220;

  @override
  SliverGridLayout getLayout(SliverConstraints constraints) {
    final int columns =
        (constraints.crossAxisExtent / (_maxCrossAxisExtent + Space.md)).ceil();
    final double usable = math.max(
      0,
      constraints.crossAxisExtent - Space.md * (columns - 1),
    );
    final double width = usable / columns;
    final double height = width + kProductCardTextExtent;

    return SliverGridRegularTileLayout(
      crossAxisCount: columns,
      mainAxisStride: height + Space.md,
      crossAxisStride: width + Space.md,
      childMainAxisExtent: height,
      childCrossAxisExtent: width,
      reverseCrossAxis: axisDirectionIsReversed(constraints.crossAxisDirection),
    );
  }

  @override
  bool shouldRelayout(ProductGridDelegate oldDelegate) => false;
}
