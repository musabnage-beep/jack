import 'dart:math' as math;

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
      body: DecoratedBox(
        decoration: BoxDecoration(
          gradient: LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            colors: <Color>[
              colors.brandGradientTop,
              colors.brandGradientBottom,
            ],
          ),
        ),
        child: SafeArea(
          child: Center(
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: <Widget>[
                const JackWordmark(size: 96),
                const SizedBox(height: Space.xl2),
                const JackLogotype(onDark: true),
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
      ),
    );
  }
}

/// The mark: a shopping bag with a J in it, as the reference designs draw it.
///
/// Drawn rather than shipped as an asset. The app has no asset bundle, and a
/// painted mark scales to any size and recolours for a light or dark ground
/// without a second file - which a flattened PNG of the same thing does not.
///
/// [onDark] swaps which half is the ink: a white bag with a purple letter on the
/// splash, a purple bag with a white letter on the sign-in screen.
class JackWordmark extends StatelessWidget {
  const JackWordmark({super.key, this.size = 64, this.onDark = true});

  final double size;
  final bool onDark;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final Color bag = onDark ? colors.onPrimary : colors.primary;
    final Color letter = onDark ? colors.primary : colors.onPrimary;

    return Semantics(
      label: 'جاك ماركت',
      image: true,
      child: SizedBox.square(
        dimension: size,
        child: CustomPaint(
          painter: _BagPainter(bag: bag, letter: letter),
        ),
      ),
    );
  }
}

/// "JACK MARKET", the Latin logotype under the mark.
///
/// Laid out left to right even though the app is right to left: this is a
/// logotype rather than a sentence, and a mirrored wordmark is a different
/// wordmark. The Arabic name is not printed beside it because [JackWordmark]
/// already carries it for a screen reader, and saying it twice makes the splash
/// read the brand out two times running.
class JackLogotype extends StatelessWidget {
  const JackLogotype({required this.onDark, super.key});

  final bool onDark;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final Color ink = onDark ? colors.onPrimary : colors.textPrimary;
    final TextTheme text = Theme.of(context).textTheme;

    return ExcludeSemantics(
      child: Column(
        children: <Widget>[
          Text(
            'JACK',
            textDirection: TextDirection.ltr,
            style: text.headlineMedium?.copyWith(
              color: ink,
              fontWeight: FontWeight.w800,
              letterSpacing: 2,
            ),
          ),
          const SizedBox(height: Space.xxs),
          Text(
            'MARKET',
            textDirection: TextDirection.ltr,
            style: text.titleSmall?.copyWith(
              color: ink.withValues(alpha: 0.88),
              letterSpacing: 7,
            ),
          ),
        ],
      ),
    );
  }
}

/// Paints the bag silhouette and sets the letter into it.
///
/// The letter is painted over the filled bag rather than cut out of it. On a
/// solid bag the two are indistinguishable, and a real knockout would need a
/// saved layer on every frame of a screen that exists for two seconds.
class _BagPainter extends CustomPainter {
  const _BagPainter({required this.bag, required this.letter});

  final Color bag;
  final Color letter;

  @override
  void paint(Canvas canvas, Size size) {
    final double w = size.width;
    final double h = size.height;

    // The handle is drawn first so that the body's corner radius covers the
    // point where the two meet.
    canvas.drawArc(
      Rect.fromLTWH(w * 0.30, h * 0.08, w * 0.40, h * 0.34),
      math.pi,
      math.pi,
      false,
      Paint()
        ..color = bag
        ..style = PaintingStyle.stroke
        ..strokeWidth = w * 0.075
        ..strokeCap = StrokeCap.round,
    );

    canvas.drawRRect(
      RRect.fromRectAndRadius(
        Rect.fromLTRB(w * 0.10, h * 0.26, w * 0.90, h * 0.96),
        Radius.circular(w * 0.22),
      ),
      Paint()..color = bag,
    );

    final TextPainter glyph = TextPainter(
      text: TextSpan(
        text: 'J',
        style: TextStyle(
          color: letter,
          fontSize: h * 0.46,
          fontWeight: FontWeight.w700,
          height: 1,
        ),
      ),
      textDirection: TextDirection.ltr,
    )..layout();

    glyph.paint(
      canvas,
      Offset((w - glyph.width) / 2, h * 0.61 - glyph.height / 2),
    );
  }

  @override
  bool shouldRepaint(_BagPainter oldDelegate) =>
      oldDelegate.bag != bag || oldDelegate.letter != letter;
}
