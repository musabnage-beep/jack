import 'package:flutter/material.dart';

import '../theme/colors.dart';
import '../theme/tokens.dart';

/// A remote image with all three of its states handled.
///
/// [Image.network] has no placeholder and its default error is a broken-image
/// glyph on a transparent background, which in a grid of products reads as a
/// rendering bug rather than as "no photo". Both the empty case and the failed
/// case land on the same neutral tile here, because to a customer they are the
/// same thing.
class ProductImage extends StatelessWidget {
  const ProductImage({
    required this.url,
    super.key,
    this.size,
    this.borderRadius,
    this.fit = BoxFit.cover,
  });

  final String? url;
  final double? size;
  final BorderRadius? borderRadius;
  final BoxFit fit;

  @override
  Widget build(BuildContext context) {
    final BorderRadius radius = borderRadius ?? Radii.cardRadius;
    final String? source = url;

    final Widget content = (source == null || source.isEmpty)
        ? _Placeholder(size: size)
        : Image.network(
            source,
            fit: fit,
            width: size,
            height: size,
            errorBuilder: (_, _, _) => _Placeholder(size: size),
            loadingBuilder:
                (
                  BuildContext context,
                  Widget child,
                  ImageChunkEvent? progress,
                ) => progress == null ? child : _Skeleton(size: size),
          );

    return ClipRRect(
      borderRadius: radius,
      child: SizedBox(width: size, height: size, child: content),
    );
  }
}

class _Placeholder extends StatelessWidget {
  const _Placeholder({this.size});

  final double? size;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    return ColoredBox(
      color: colors.surfaceMuted,
      child: Center(
        child: Icon(
          Icons.image_not_supported_outlined,
          color: colors.textDisabled,
          size: (size ?? 64) * 0.3,
        ),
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
