import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../models/catalog.dart';
import '../theme/colors.dart';
import '../theme/tokens.dart';
import 'product_image.dart';

/// The drawn stand-in for a category that has no photograph.
///
/// The catalogue ships `iconName` for every category and `imageUrl` for almost
/// none, so a strip of category tiles that only knows how to render a photo is a
/// strip of grey squares. The names the API sends - `carrot`, `milk`, `bread` -
/// are resolved here to a glyph and a tint, which means the shelf reads as
/// designed rather than as broken, and reads that way offline too.
///
/// The tints are deliberately *not* all purple. Purple stays the brand: it owns
/// the app bar, the buttons, the price and every badge. These eight are
/// wayfinding - the eye finds "the green one" in a horizontal strip far faster
/// than it reads an Arabic label under it - so they are muted enough to sit
/// under brand chrome without competing with it.
@immutable
class CategoryArt {
  const CategoryArt({
    required this.icon,
    required this.emoji,
    required this.foreground,
    required this.background,
  });

  final IconData icon;

  /// The picture the customer actually sees on a tile.
  ///
  /// An emoji rather than a drawn asset or a Material glyph, for three reasons
  /// that all point the same way. The reference pack's aisles are *colour
  /// photographs of food* - a red tomato, a brown loaf - and a monochrome
  /// outline in a purple circle is the single clearest way this screen differed
  /// from it. The app ships no asset bundle, so a raster would have to be
  /// authored at three densities for each of eight aisles and kept in step with
  /// a catalogue the server owns. And the platform already carries a colour font
  /// for exactly these shapes, at every size, on every device since Android 4.4
  /// and iOS 6.
  ///
  /// [icon] is kept beside it, because a few places - an empty state, a
  /// `fallbackIcon` on a failed photo - need an `IconData` and should tint with
  /// the theme rather than stay full-colour.
  final String emoji;

  /// The glyph colour in a light theme. Dark-theme variants are derived from
  /// this rather than listed, because a pastel [background] on a dark surface
  /// glows, and eight more hand-picked constants is eight more things to drift.
  final Color foreground;
  final Color background;

  static const CategoryArt fallback = CategoryArt(
    icon: Icons.shopping_basket_rounded,
    emoji: '🛒',
    foreground: Color(0xFF7C3AED),
    background: Color(0xFFEDE9FE),
  );

  /// Keyed on the API's `iconName`, with the category slug accepted as a second
  /// chance so a renamed icon degrades to the right picture instead of to the
  /// basket.
  static const Map<String, CategoryArt> _byName = <String, CategoryArt>{
    'carrot': CategoryArt(
      icon: Icons.eco_rounded,
      emoji: '🥕',
      foreground: Color(0xFF15803D),
      background: Color(0xFFDCFCE7),
    ),
    'milk': CategoryArt(
      icon: Icons.egg_alt_rounded,
      emoji: '🥛',
      foreground: Color(0xFF1D4ED8),
      background: Color(0xFFDBEAFE),
    ),
    'bread': CategoryArt(
      icon: Icons.bakery_dining_rounded,
      emoji: '🍞',
      foreground: Color(0xFFB45309),
      background: Color(0xFFFEF3C7),
    ),
    'drumstick': CategoryArt(
      icon: Icons.kebab_dining_rounded,
      emoji: '🍗',
      foreground: Color(0xFFBE123C),
      background: Color(0xFFFFE4E6),
    ),
    'cup': CategoryArt(
      icon: Icons.local_cafe_rounded,
      emoji: '🧃',
      foreground: Color(0xFF0E7490),
      background: Color(0xFFCFFAFE),
    ),
    'basket': CategoryArt(
      icon: Icons.rice_bowl_rounded,
      emoji: '🍚',
      foreground: Color(0xFF7C3AED),
      background: Color(0xFFEDE9FE),
    ),
    'cookie': CategoryArt(
      icon: Icons.cookie_rounded,
      emoji: '🍪',
      foreground: Color(0xFFC2410C),
      background: Color(0xFFFFEDD5),
    ),
    'spray': CategoryArt(
      icon: Icons.cleaning_services_rounded,
      emoji: '🧴',
      foreground: Color(0xFF4338CA),
      background: Color(0xFFE0E7FF),
    ),
  };

  static const Map<String, String> _slugAliases = <String, String>{
    'fresh-produce': 'carrot',
    'dairy-eggs': 'milk',
    'bakery': 'bread',
    'meat-poultry': 'drumstick',
    'beverages': 'cup',
    'pantry': 'basket',
    'snacks': 'cookie',
    'household': 'spray',
  };

  static CategoryArt resolve({String? iconName, String? slug}) {
    final CategoryArt? byIcon = iconName == null ? null : _byName[iconName];
    if (byIcon != null) return byIcon;
    final String? alias = slug == null ? null : _slugAliases[slug];
    return (alias == null ? null : _byName[alias]) ?? fallback;
  }

  Color glyphColor(Brightness brightness) => brightness == Brightness.dark
      ? Color.lerp(foreground, const Color(0xFFFFFFFF), 0.45)!
      : foreground;

  Color tileColor(Brightness brightness) => brightness == Brightness.dark
      ? foreground.withValues(alpha: 0.22)
      : background;
}

/// The art to put on a product that has no photograph of its own.
///
/// [categories] is the flat id-to-category map the catalogue controller builds.
/// Null when the tree has not loaded yet, or when the product's aisle is not in
/// it - a card showing some *other* aisle's picture would be worse than the
/// neutral bag, because the customer would read it as the product.
CategoryArt? artFor(Map<String, Category> categories, Product product) {
  final Category? category = categories[product.categoryId];
  if (category == null) return null;
  return CategoryArt.resolve(iconName: category.iconName, slug: category.slug);
}

/// A category's picture: its photograph if it has one, its drawn art if not.
class CategoryThumb extends StatelessWidget {
  const CategoryThumb({
    required this.category,
    required this.size,
    super.key,
    this.borderRadius,
  });

  final Category category;
  final double size;

  /// Defaults to a circle, which is what the home strip wants. List rows pass a
  /// rounded square.
  final BorderRadius? borderRadius;

  @override
  Widget build(BuildContext context) {
    final CategoryArt art = CategoryArt.resolve(
      iconName: category.iconName,
      slug: category.slug,
    );
    final String? image = category.imageUrl;
    final BorderRadius radius = borderRadius ?? BorderRadius.circular(size / 2);

    if (image == null || image.isEmpty) {
      return _ArtTile(art: art, size: size, borderRadius: radius);
    }
    return ProductImage(
      url: image,
      size: size,
      borderRadius: radius,
      fallbackIcon: art.icon,
      fallbackEmoji: art.emoji,
    );
  }
}

/// A category as the reference pack draws it: the art alone on a white card,
/// with the name either under the card or printed inside its lower edge.
///
/// One widget for the home strip and the aisle map, because those two are the
/// same object in the references and had drifted apart - the strip was tinted
/// circles and the map was list rows. They differ in exactly one respect, which
/// is [labelInside]: the strip's names sit on the page tint below their cards,
/// the aisle map's sit on the card.
///
/// No tint behind the art in either. The earlier version put the emoji on a
/// coloured disc as wayfinding - find "the green one" faster than you read the
/// Arabic under it - but the reference draws eight plain white chips, and the
/// glyphs are already full colour, so the disc was a second background
/// competing with the picture it was there to hold.
class CategoryTile extends StatelessWidget {
  const CategoryTile({
    required this.category,
    required this.label,
    required this.onTap,
    required this.tileSize,
    super.key,
    this.labelInside = false,
  });

  final Category category;
  final String label;
  final VoidCallback onTap;

  /// The card's edge when the label is outside it. With [labelInside] the card
  /// fills whatever height its parent hands down, and this is only the width
  /// the glyph is scaled against.
  final double tileSize;

  /// Print the name on the card rather than under it. The aisle map does; the
  /// home strip does not.
  final bool labelInside;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final CategoryArt art = CategoryArt.resolve(
      iconName: category.iconName,
      slug: category.slug,
    );
    final String? image = category.imageUrl;

    // The art floats on the chip rather than filling it. In the reference the
    // art is a cut-out illustration on transparent ground, so the white of the
    // card reads all the way around it; a photograph bled to the card's own
    // corners instead turns the chip *into* the photograph, and a row of eight
    // of those is a strip of pictures with no cards in it at all. The inset is
    // what puts the card back.
    const double inset = Space.sm;
    final double artSize = math.max(0, tileSize - inset * 2);

    final Widget picture = Padding(
      padding: const EdgeInsets.all(inset),
      child: image == null || image.isEmpty
          ? Center(child: EmojiGlyph(art.emoji, size: tileSize * 0.46))
          : ProductImage(
              url: image,
              size: artSize,
              borderRadius: BorderRadius.circular(Radii.md),
              fallbackIcon: art.icon,
              fallbackEmoji: art.emoji,
            ),
    );

    final Widget text = Text(
      label,
      style: Theme.of(context).textTheme.labelSmall,
      textAlign: TextAlign.center,
      maxLines: labelInside ? 1 : 2,
      overflow: TextOverflow.ellipsis,
    );

    final Widget card = Material(
      color: colors.surface,
      borderRadius: BorderRadius.circular(Radii.lg),
      elevation: 1,
      shadowColor: colors.textPrimary.withValues(alpha: 0.22),
      surfaceTintColor: Colors.transparent,
      clipBehavior: Clip.antiAlias,
      child: labelInside
          ? Column(
              children: <Widget>[
                Expanded(child: picture),
                Padding(
                  padding: const EdgeInsets.fromLTRB(
                    Space.xs,
                    0,
                    Space.xs,
                    Space.sm,
                  ),
                  child: text,
                ),
              ],
            )
          : SizedBox.square(dimension: tileSize, child: picture),
    );

    return Semantics(
      button: true,
      label: label,
      excludeSemantics: true,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(Radii.lg),
        child: labelInside
            ? card
            : Column(
                mainAxisSize: MainAxisSize.min,
                children: <Widget>[
                  card,
                  const SizedBox(height: Space.sm),
                  text,
                ],
              ),
      ),
    );
  }
}

class _ArtTile extends StatelessWidget {
  const _ArtTile({
    required this.art,
    required this.size,
    required this.borderRadius,
  });

  final CategoryArt art;
  final double size;
  final BorderRadius borderRadius;

  @override
  Widget build(BuildContext context) {
    final Brightness brightness = Theme.of(context).brightness;
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: art.tileColor(brightness),
        borderRadius: borderRadius,
      ),
      child: Center(child: EmojiGlyph(art.emoji, size: size * 0.52)),
    );
  }
}
