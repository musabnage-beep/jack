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
  });

  final String? url;
  final double? size;
  final BorderRadius? borderRadius;
  final BoxFit fit;

  /// The glyph to draw when there is no photo. Defaults to a shopping bag;
  /// callers that know the category pass its own icon instead.
  final IconData? fallbackIcon;

  @override
  Widget build(BuildContext context) {
    final BorderRadius radius = borderRadius ?? Radii.cardRadius;
    final String? source = url;

    final Widget content = (source == null || source.isEmpty)
        ? _Placeholder(size: size, icon: fallbackIcon)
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
                  errorBuilder: (_, _, _) =>
                      _Placeholder(size: size, icon: fallbackIcon),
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
  const _Placeholder({this.size, this.icon});

  final double? size;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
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
          return Center(
            child: Icon(
              icon ?? Icons.shopping_bag_outlined,
              color: colors.primary.withValues(alpha: 0.38),
              size: (extent.isFinite && extent > 0 ? extent : 64) * 0.34,
            ),
          );
        },
      ),
    );
  }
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
