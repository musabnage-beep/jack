import 'package:flutter/material.dart';

import '../theme/colors.dart';
import '../theme/tokens.dart';

/// What is on screen while the app works out where the customer should land.
///
/// The one place purple fills the screen. Everywhere else it is an accent on
/// white, per the brand direction; a full-bleed brand colour on a product grid
/// would fight every photograph on it.
class SplashScreen extends StatelessWidget {
  const SplashScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;

    return Scaffold(
      backgroundColor: colors.primary,
      body: SafeArea(
        child: Center(
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: <Widget>[
              const JackWordmark(size: 88),
              const SizedBox(height: Space.xl2),
              Text(
                'جاك ماركت',
                style: Theme.of(
                  context,
                ).textTheme.displaySmall?.copyWith(color: colors.onPrimary),
              ),
              const SizedBox(height: Space.sm),
              Text(
                'بقالتك توصلك',
                style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                  color: colors.onPrimary.withValues(alpha: 0.85),
                ),
              ),
              const SizedBox(height: Space.xl5),
              SizedBox.square(
                dimension: 22,
                child: CircularProgressIndicator(
                  strokeWidth: 2,
                  color: colors.onPrimary.withValues(alpha: 0.9),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// The mark, drawn rather than shipped as an asset.
///
/// There is no logo file in the brief and no reference image was provided, so
/// this is a deliberately plain geometric stand-in built from the palette. It is
/// one widget, so replacing it with the real artwork is one change.
class JackWordmark extends StatelessWidget {
  const JackWordmark({super.key, this.size = 64, this.onDark = true});

  final double size;
  final bool onDark;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: onDark ? colors.onPrimary : colors.primarySurface,
        borderRadius: BorderRadius.circular(size * 0.28),
      ),
      child: Icon(
        Icons.storefront_rounded,
        size: size * 0.5,
        color: colors.primary,
      ),
    );
  }
}
