import 'package:flutter/material.dart';

import '../models/catalog.dart';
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
    required this.foreground,
    required this.background,
  });

  final IconData icon;

  /// The glyph colour in a light theme. Dark-theme variants are derived from
  /// this rather than listed, because a pastel [background] on a dark surface
  /// glows, and eight more hand-picked constants is eight more things to drift.
  final Color foreground;
  final Color background;

  static const CategoryArt fallback = CategoryArt(
    icon: Icons.shopping_basket_rounded,
    foreground: Color(0xFF7C3AED),
    background: Color(0xFFEDE9FE),
  );

  /// Keyed on the API's `iconName`, with the category slug accepted as a second
  /// chance so a renamed icon degrades to the right picture instead of to the
  /// basket.
  static const Map<String, CategoryArt> _byName = <String, CategoryArt>{
    'carrot': CategoryArt(
      icon: Icons.eco_rounded,
      foreground: Color(0xFF15803D),
      background: Color(0xFFDCFCE7),
    ),
    'milk': CategoryArt(
      icon: Icons.egg_alt_rounded,
      foreground: Color(0xFF1D4ED8),
      background: Color(0xFFDBEAFE),
    ),
    'bread': CategoryArt(
      icon: Icons.bakery_dining_rounded,
      foreground: Color(0xFFB45309),
      background: Color(0xFFFEF3C7),
    ),
    'drumstick': CategoryArt(
      icon: Icons.kebab_dining_rounded,
      foreground: Color(0xFFBE123C),
      background: Color(0xFFFFE4E6),
    ),
    'cup': CategoryArt(
      icon: Icons.local_cafe_rounded,
      foreground: Color(0xFF0E7490),
      background: Color(0xFFCFFAFE),
    ),
    'basket': CategoryArt(
      icon: Icons.rice_bowl_rounded,
      foreground: Color(0xFF7C3AED),
      background: Color(0xFFEDE9FE),
    ),
    'cookie': CategoryArt(
      icon: Icons.cookie_rounded,
      foreground: Color(0xFFC2410C),
      background: Color(0xFFFFEDD5),
    ),
    'spray': CategoryArt(
      icon: Icons.cleaning_services_rounded,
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
      child: Center(
        child: Icon(
          art.icon,
          size: size * 0.46,
          color: art.glyphColor(brightness),
        ),
      ),
    );
  }
}
