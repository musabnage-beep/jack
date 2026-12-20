import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';

import '../models/catalog.dart';
import '../models/enums.dart';
import '../theme/colors.dart';
import '../theme/tokens.dart';
import 'category_art.dart';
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
    this.art,
    this.quantityInCart = 0,
    this.busy = false,
  });

  final Product product;
  final AppLocale locale;
  final VoidCallback onTap;
  final VoidCallback onAdd;

  /// The art of the aisle this product sits in, used when it has no photograph
  /// - which, in this catalogue, is all of them.
  ///
  /// Passed in rather than looked up here, because the mapping from a product's
  /// `categoryId` to a category lives in `CatalogController` and a card has no
  /// business reaching for a controller. Null is allowed and degrades to the
  /// generic bag: the cart and the order screens show products whose category
  /// was never fetched.
  final CategoryArt? art;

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
        // No outline. The reference pack's cards are white rectangles lifted
        // off the page by a shadow and nothing else; a hairline *and* a shadow
        // are two statements of the same edge, and across a field of a dozen
        // cards the second one reads as a wireframe.
        child: ClipRRect(
          borderRadius: Radii.cardRadius,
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
                      fallbackIcon: art?.icon,
                      fallbackEmoji: art?.emoji,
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
                    // The badge sits in the corner the reading eye leaves last -
                    // the end of the first line - which in an RTL layout is the
                    // top left. It is where every reference crop puts it, and
                    // it keeps the badge off the product name's side.
                    if (product.isDiscounted && available)
                      PositionedDirectional(
                        top: Space.sm,
                        end: Space.sm,
                        child: DiscountBadge(product.discountBasisPoints),
                      ),
                    // On the picture, in the corner opposite the badge.
                    //
                    // The reference's card is a photograph over a centred name
                    // over a centred price and nothing else - there is no add
                    // control on it at all. Deleting ours is not an option:
                    // adding to the basket from a shelf is a capability the app
                    // has and a redesign is not allowed to remove it. Putting
                    // it on the image is the arrangement that leaves the text
                    // block exactly as the reference draws it while keeping the
                    // button a thumb can reach.
                    PositionedDirectional(
                      bottom: Space.sm,
                      start: Space.sm,
                      child: _AddButton(
                        enabled: available,
                        busy: busy,
                        quantity: quantityInCart,
                        onPressed: onAdd,
                      ),
                    ),
                  ],
                ),
              ),
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(
                    Space.sm,
                    Space.md,
                    Space.sm,
                    Space.md,
                  ),
                  // Centred, which is what the reference draws and what the
                  // left-aligned block this replaced did not. With the button
                  // off the text block there is nothing left to align against,
                  // and a centred name under a centred photograph is the whole
                  // card reading as one object.
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.center,
                    children: <Widget>[
                      Text(
                        product.name.resolve(locale),
                        style: text.bodyMedium,
                        textAlign: TextAlign.center,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                      ),
                      const Spacer(),
                      // Side by side rather than stacked. The reference prints
                      // one price line, so the struck-through original cannot
                      // have a line of its own without making this card a line
                      // taller than every undiscounted one beside it.
                      Row(
                        mainAxisAlignment: MainAxisAlignment.center,
                        crossAxisAlignment: CrossAxisAlignment.baseline,
                        textBaseline: TextBaseline.alphabetic,
                        mainAxisSize: MainAxisSize.min,
                        children: <Widget>[
                          Flexible(
                            child: PriceText(
                              product.price,
                              style: text.titleSmall,
                              // Dark, not purple. Purple is the brand's and it
                              // is already on the badge above; the reference
                              // sets the price in the body ink and lets its
                              // weight carry it.
                              color: colors.textPrimary,
                            ),
                          ),
                          if (product.isDiscounted) ...<Widget>[
                            const SizedBox(width: Space.xs),
                            Flexible(
                              child: ComparePriceText(product.compareAtPrice!),
                            ),
                          ],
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

  /// Under the 48 the touch-target rule asks for, deliberately: the button is
  /// over the product's photograph and a 48pt disc covers a quarter of a card
  /// in a two-column grid. The whole card is the other way to reach this
  /// product, and the one it opens has a full-width add button.
  static const double _diameter = 36;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final bool active = enabled && !busy;
    final bool inCart = quantity > 0;

    // Sits on the photograph now, so it is filled rather than tinted and it
    // carries a shadow: a pale lilac chip is legible on white and invisible on
    // a picture of a lemon.
    return Semantics(
      button: true,
      enabled: active,
      label: inCart ? 'في السلة: $quantity' : 'أضف إلى السلة',
      child: SizedBox(
        height: _diameter,
        child: Material(
          color: active ? colors.primary : colors.surfaceMuted,
          shape: const StadiumBorder(),
          elevation: 2,
          shadowColor: colors.overlay.withValues(alpha: 0.45),
          child: InkWell(
            onTap: active ? onPressed : null,
            customBorder: const StadiumBorder(),
            child: Padding(
              padding: EdgeInsets.symmetric(
                horizontal: inCart ? Space.sm : Space.xs,
              ),
              child: Center(
                child: busy
                    ? SizedBox.square(
                        dimension: 16,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: colors.onPrimary,
                        ),
                      )
                    : Row(
                        mainAxisSize: MainAxisSize.min,
                        children: <Widget>[
                          Icon(
                            Icons.add_rounded,
                            size: 20,
                            color: active
                                ? colors.onPrimary
                                : colors.textDisabled,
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
/// lines of `bodyMedium` for the name (it is `maxLines: 2`), and one price line
/// of `titleSmall`. Measured on device rather than summed from the tokens,
/// because the Arabic face's line box is a few px looser than `fontSize *
/// height` predicts.
///
/// It was 124 while the add button shared this block with the price. The button
/// is on the photograph now and the struck-through original sits beside the
/// price rather than above it, so two rows came out of the budget and one went
/// back in.
///
/// A name that fits on one line just leaves more room for the `Spacer`, which
/// is what it is there for.
const double kProductCardTextExtent = 102;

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
