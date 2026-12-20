import 'package:flutter/material.dart';

import '../theme/colors.dart';
import '../theme/tokens.dart';

/// A remote image with all three of its states handled.
///
/// [Image.network] has no placeholder and its default error is a broken-image
/// glyph on a transparent background, which in a grid of products reads as a
/// rendering bug rather than as "no photo". Both the empty case and the failed
/// case land on the same tile here, because to a customer they are the same
/// thing.
///
/// That tile is branded rather than neutral. Most of the catalogue has no
/// photograph, so this is not a rare edge - it is what the shelf mostly looks
/// like, and a wall of grey "image not supported" glyphs is the single loudest
/// reason the app reads as unfinished.
class ProductImage extends StatelessWidget {
  const ProductImage({
    required this.url,
    super.key,
    this.size,
    this.borderRadius,
    this.fit = BoxFit.cover,
    this.fallbackIcon,
    this.fallbackEmoji,
  });

  final String? url;
  final double? size;
  final BorderRadius? borderRadius;
  final BoxFit fit;

  /// The glyph to draw when there is no photo. Defaults to a shopping bag;
  /// callers that know the category pass its own icon instead.
  final IconData? fallbackIcon;

  /// Preferred over [fallbackIcon] when both are given.
  ///
  /// A grid where every tile is the same tinted shopping bag tells the customer
  /// nothing except that the shop has no photographs. The *category's* picture
  /// on each tile at least says what is in the packet, and it makes a shelf of
  /// twenty products look like twenty different things, which is most of what a
  /// photograph was doing there.
  final String? fallbackEmoji;

  @override
  Widget build(BuildContext context) {
    final BorderRadius radius = borderRadius ?? Radii.cardRadius;
    final String? source = url;

    final Widget content = (source == null || source.isEmpty)
        ? _Placeholder(size: size, icon: fallbackIcon, emoji: fallbackEmoji)
        : LayoutBuilder(
            // The width is read from layout rather than from [size] because the
            // grid does not pass one: the card constrains this through an
            // `AspectRatio` and a `StackFit.expand`, so the only thing that
            // knows how big the tile is, is the tile.
            builder: (BuildContext context, BoxConstraints constraints) =>
                Image.network(
                  source,
                  fit: fit,
                  width: size,
                  height: size,
                  // Decode at the size it is drawn at, not the size it was
                  // uploaded at. A 1200px photo in a 170px tile otherwise
                  // decodes to ~5.8MB of bitmap, and twenty of those evict each
                  // other out of Flutter's image cache - so scrolling back up a
                  // grid re-downloads and re-decodes photos that were on screen
                  // a second ago. That re-decode happens on the raster path and
                  // is what drops the frames.
                  cacheWidth: _decodeWidth(context, constraints),
                  errorBuilder: (_, _, _) => _Placeholder(
                    size: size,
                    icon: fallbackIcon,
                    emoji: fallbackEmoji,
                  ),
                  loadingBuilder:
                      (
                        BuildContext context,
                        Widget child,
                        ImageChunkEvent? progress,
                      ) => progress == null ? child : _Skeleton(size: size),
                ),
          );

    return ClipRRect(
      borderRadius: radius,
      child: SizedBox(width: size, height: size, child: content),
    );
  }

  /// The decode width in device pixels, or null to decode at full size.
  ///
  /// Null is the honest answer for an unbounded constraint - a width this code
  /// cannot know is better decoded too large than decoded to a guess and drawn
  /// blurry.
  int? _decodeWidth(BuildContext context, BoxConstraints constraints) {
    final double width = size ?? constraints.maxWidth;
    if (!width.isFinite || width <= 0) return null;
    return (width * MediaQuery.devicePixelRatioOf(context)).round();
  }
}

class _Placeholder extends StatelessWidget {
  const _Placeholder({this.size, this.icon, this.emoji});

  final double? size;
  final IconData? icon;
  final String? emoji;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final String? picture = emoji;

    return DecoratedBox(
      decoration: BoxDecoration(
        // A faint wash rather than a flat fill, so a grid of them has some
        // depth instead of reading as one large grey rectangle.
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: <Color>[colors.primarySurface, colors.surfaceMuted],
        ),
      ),
      child: LayoutBuilder(
        // Same reason as the image itself: in a grid nobody passes [size], and
        // a glyph sized off a 64px guess is a dot in a 170px tile.
        builder: (BuildContext context, BoxConstraints constraints) {
          final double extent = size ?? constraints.biggest.shortestSide;
          final double box = extent.isFinite && extent > 0 ? extent : 64;
          return Center(
            child: picture == null
                ? Icon(
                    icon ?? Icons.shopping_bag_outlined,
                    color: colors.primary.withValues(alpha: 0.38),
                    size: box * 0.34,
                  )
                // Not dimmed the way the glyph is. The glyph is tinted down
                // because it is a stand-in admitting there is no picture; this
                // one is meant to be looked at.
                : EmojiGlyph(picture, size: box * 0.42),
          );
        },
      ),
    );
  }
}

/// One emoji, sized like an icon.
///
/// `Text` with a font size is the whole implementation, but two details are
/// not obvious and both have bitten this screen. `height: 1` removes the font's
/// line spacing, without which a glyph asked for 40px occupies about 56 and
/// sits off-centre in its box. And emoji carry their own colour, so no
/// `TextStyle.color` is set - passing one is silently ignored by the colour
/// font and only misleads the next reader.
class EmojiGlyph extends StatelessWidget {
  const EmojiGlyph(this.emoji, {required this.size, super.key});

  final String emoji;
  final double size;

  @override
  Widget build(BuildContext context) => Text(
    emoji,
    textAlign: TextAlign.center,
    // Fixed against the OS text-size setting. Everything around this is a box
    // with a hard dimension - a 68pt tile, a square grid cell - so a customer
    // on 1.3x scale would get a picture that no longer fits the card it is in.
    textScaler: TextScaler.noScaling,
    style: TextStyle(fontSize: size, height: 1),
  );
}

class _Skeleton extends StatelessWidget {
  const _Skeleton({this.size});

  final double? size;

  @override
  Widget build(BuildContext context) =>
      ColoredBox(color: context.colors.skeleton);
}

/// A grey block standing in for content that has not arrived.
///
/// Static, not shimmering. A repeating animation behind every card is motion the
/// customer did not ask for, and it keeps the screen "busy" long after the eye
/// has understood that nothing is there yet.
class Skeleton extends StatelessWidget {
  const Skeleton({
    super.key,
    this.width,
    this.height = 14,
    this.radius = Radii.sm,
  });

  final double? width;
  final double height;
  final double radius;

  @override
  Widget build(BuildContext context) => Container(
    width: width,
    height: height,
    decoration: BoxDecoration(
      color: context.colors.skeleton,
      borderRadius: BorderRadius.circular(radius),
    ),
  );
}
