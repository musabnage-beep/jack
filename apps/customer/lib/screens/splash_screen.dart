import 'dart:async';
import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../state/session_controller.dart';
import '../theme/colors.dart';
import '../theme/tokens.dart';
import '../theme/typography.dart';

/// The leaf on the mark.
///
/// A file-level constant rather than a role on [JackColors], because it is not a
/// role: nothing but this one drawing is ever allowed to be this green. Putting
/// it in the palette would invite a button to use it.
const Color _leaf = Color(0xFF45C16C);

/// How long the opening sequence takes to play out.
///
/// 2.5 seconds, because that is where the storyboard ends. Every [Interval]
/// below is a pair of those seconds divided by this, so the beats are the
/// board's beats and not an approximation of them:
///
/// | storyboard        |            | fraction    |
/// |-------------------|------------|-------------|
/// | فتح التطبيق       | 0.0 - 0.4s | 0.00 - 0.16 |
/// | ظهور الأيقونة     | 0.4 - 0.8s | 0.16 - 0.32 |
/// | تكوين الشعار      | 0.8 - 1.4s | 0.32 - 0.56 |
/// | الشعار كامل       | 1.4 - 2.0s | 0.56 - 0.80 |
/// | ثبات الشعار       | 2.0 - 2.5s | 0.80 - 1.00 |
///
/// Nothing waits on this animation - it is decoration over work that is already
/// happening, and the router takes the screen away whenever it is ready,
/// mid-sequence or not.
const Duration kSplashSequence = Duration(milliseconds: 2500);

/// When a launch stops looking like a launch and starts looking like a hang.
///
/// Past the end of the sequence, and past the deadline the session controller
/// gives the server, so reaching this means something outside both is stuck.
const Duration _kSlowLaunch = Duration(seconds: 9);

/// The size the mark settles at, from `تكوين الشعار` onwards.
///
/// Measured off the board rather than guessed: the white tile in frame 3 is
/// 0.464 of the screen's width, which on a 411dp phone is 191. The same number
/// falls out of frame 4 independently - the bag's body there is 0.371 of the
/// width, and the body is 0.8 of the box [JackMark] is given, so the box is
/// 0.464 again. The mark does not change size once it has finished growing;
/// the bag only *looks* smaller than the tile because of that inset.
const double _kMarkSize = 190;

/// How big the mark is during `ظهور الأيقونة`, before stage three enlarges it.
///
/// The board draws the tile at 0.386 of the screen in frame 2 against 0.464 in
/// frame 3, and labels frame 3 `تكبير وتكوين الشعار` - *enlarging* and forming.
/// So the mark does change size here, deliberately, over 600ms; what used to
/// read as a jump was a size change happening in the same instant as a shape
/// change, which is now a separate beat ending before the bag starts to open.
const double _kIconScale = 0.386 / 0.464;

/// The logotype's cap size on the splash.
///
/// Bigger than the sign-in screen's, because the board sets `JACK` as wide as
/// the bag's body above it and the body is 152dp at this mark size.
const double _kLogotypeSize = 44;

/// Reserved for the logotype from the first frame.
///
/// The column is centred, so a logotype that only takes up room once it fades
/// in would push the mark upwards at 1.4s - the one moment the board holds the
/// mark perfectly still. Fixed, rather than measured, because the slot only has
/// to be big enough: anything spare is split evenly above and below.
const double _kLogotypeSlot = 104;

/// How far above the screen's centre the mark ends up, given the column above.
///
/// The rings in `تكوين الشعار` leave the mark, not the middle of the phone, and
/// the painter is full-bleed behind everything - so it has to be told. Half the
/// space the logotype and its gap occupy below the mark.
const double _kMarkOffsetY = -(Space.xl2 + _kLogotypeSlot) / 2;

/// What is on screen while the app works out where the customer should land.
///
/// The one place purple fills the screen. Everywhere else it is an accent on
/// white, per the brand direction; a full-bleed brand colour on a product grid
/// would fight every photograph on it.
///
/// The sequence, as the reference pack draws it: an empty purple field, then the
/// app icon the customer just tapped, then rings spreading out of it, then the
/// icon opening into the full logo, and a light wave across the foot of the
/// screen. Each stage is an [Interval] on one controller, so the whole thing is
/// a single forward run that settles - a repeating animation here would hang
/// `pumpAndSettle` in any test that ever renders this screen.
class SplashScreen extends StatefulWidget {
  const SplashScreen({super.key});

  @override
  State<SplashScreen> createState() => _SplashScreenState();
}

class _SplashScreenState extends State<SplashScreen>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: kSplashSequence,
  )..forward();

  /// `ظهور الأيقونة` - the mark fades up out of the middle of the screen.
  ///
  /// `easeOutCubic` rather than `easeOutBack`. The overshoot was the single
  /// most obvious thing wrong with the old sequence - a logo that springs past
  /// its size and settles back reads as a bounce, not as an arrival.
  late final Animation<double> _mark = CurvedAnimation(
    parent: _controller,
    curve: const Interval(0.16, 0.32, curve: Curves.easeOutCubic),
  );

  /// How big the mark is, across the whole run.
  ///
  /// Written as one sequence rather than as a scale per stage so that there is
  /// a single answer at every instant and the beats cannot overlap: it grows in
  /// from nothing at `ظهور الأيقونة`, grows again at `تكوين الشعار`, and is
  /// pinned for the rest.
  late final Animation<double> _markScale =
      TweenSequence<double>(<TweenSequenceItem<double>>[
        TweenSequenceItem<double>(
          tween: ConstantTween<double>(_kIconScale * 0.8),
          weight: 16,
        ),
        TweenSequenceItem<double>(
          tween: Tween<double>(
            begin: _kIconScale * 0.8,
            end: _kIconScale,
          ).chain(CurveTween(curve: Curves.easeOutCubic)),
          weight: 16,
        ),
        TweenSequenceItem<double>(
          tween: Tween<double>(
            begin: _kIconScale,
            end: 1,
          ).chain(CurveTween(curve: Curves.easeInOutCubic)),
          weight: 24,
        ),
        TweenSequenceItem<double>(tween: ConstantTween<double>(1), weight: 44),
      ]).animate(_controller);

  /// `تكوين الشعار` - rings spread out of the mark as it enlarges.
  ///
  /// Runs a beat past the end of its own stage so the outermost ring is still
  /// travelling when the bag starts to open, which is how the board draws the
  /// handover between frames 3 and 4.
  late final Animation<double> _ripple = CurvedAnimation(
    parent: _controller,
    curve: const Interval(0.32, 0.64, curve: Curves.easeOut),
  );

  /// `الشعار كامل`, first half - the tile opens into the bag.
  ///
  /// One drawing all the way through, driven from 0 to 1 - *not* two marks
  /// crossfading. See [_MarkPainter.open] for why that distinction is the whole
  /// fix.
  late final Animation<double> _open = CurvedAnimation(
    parent: _controller,
    curve: const Interval(0.56, 0.76, curve: Curves.easeInOutCubic),
  );

  /// `الشعار كامل`, second half - `ظهور اسم Jack Market` under the bag.
  late final Animation<double> _logo = CurvedAnimation(
    parent: _controller,
    curve: const Interval(0.64, 0.80, curve: Curves.easeOutCubic),
  );

  /// `ثبات الشعار` - the logo holds, and a light wave crosses beneath it.
  late final Animation<double> _wave = CurvedAnimation(
    parent: _controller,
    curve: const Interval(0.80, 1, curve: Curves.easeInOut),
  );

  /// Set once the launch has been on this screen long enough that the customer
  /// is entitled to be told something.
  ///
  /// The splash is a waiting room with no door: it is shown for exactly as long
  /// as the app cannot say whether there is a session, and if that answer never
  /// comes the screen is indistinguishable from a freeze. The deadline in
  /// [SessionController.bootstrap] means that should not happen - this is what
  /// covers the case where it does anyway.
  bool _slow = false;
  Timer? _slowTimer;

  /// Whether the storyboard has finished playing.
  ///
  /// Gates the spinner. The board's last frame is the held logo over a light
  /// wave and nothing else, so for the 2.5 seconds it describes there must be
  /// no spinner on screen at all; a launch still unresolved after that is
  /// outside the board, and is the only case that needs one.
  bool _settled = false;

  @override
  void initState() {
    super.initState();
    _controller.addStatusListener(_onSequenceStatus);
    _slowTimer = Timer(_kSlowLaunch, () {
      if (mounted) setState(() => _slow = true);
    });
  }

  void _onSequenceStatus(AnimationStatus status) {
    if (status == AnimationStatus.completed && mounted) {
      setState(() => _settled = true);
    }
  }

  @override
  void dispose() {
    _slowTimer?.cancel();
    _controller
      ..removeStatusListener(_onSequenceStatus)
      ..dispose();
    super.dispose();
  }

  void _retry() {
    setState(() {
      _slow = false;
      _slowTimer?.cancel();
      _slowTimer = Timer(_kSlowLaunch, () {
        if (mounted) setState(() => _slow = true);
      });
    });
    unawaited(context.read<SessionController>().bootstrap());
  }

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
        child: Stack(
          fit: StackFit.expand,
          children: <Widget>[
            // Painted behind everything else and ignoring the safe area: the
            // rings and the wave are meant to run off the edges of the phone.
            RepaintBoundary(
              child: CustomPaint(
                painter: _RipplePainter(
                  progress: _ripple,
                  ink: colors.onPrimary,
                ),
              ),
            ),
            RepaintBoundary(
              child: CustomPaint(
                painter: _WavePainter(progress: _wave, ink: colors.onPrimary),
              ),
            ),
            SafeArea(
              child: Center(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: <Widget>[
                    _Stage(
                      opacity: _mark,
                      scale: _markScale,
                      child: JackMark(size: _kMarkSize, open: _open),
                    ),
                    const SizedBox(height: Space.xl2),
                    // The slot is there from the first frame even though what
                    // goes in it is not, so that `ظهور اسم Jack Market` cannot
                    // shove the mark upwards as it arrives.
                    SizedBox(
                      height: _kLogotypeSlot,
                      child: _Stage(
                        opacity: _logo,
                        child: const JackLogotype(
                          onDark: true,
                          size: _kLogotypeSize,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
            // Out of the column on purpose: it appears after the sequence, and
            // anything that appears late must not be able to move the logo.
            Positioned(
              left: 0,
              right: 0,
              bottom: Space.xl6,
              child: SafeArea(
                top: false,
                child: Center(
                  child: AnimatedOpacity(
                    opacity: _settled && !_slow ? 1 : 0,
                    duration: const Duration(milliseconds: 300),
                    child: SizedBox.square(
                      dimension: 22,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        color: colors.onPrimary.withValues(alpha: 0.9),
                      ),
                    ),
                  ),
                ),
              ),
            ),
            // Anchored to the foot of the screen rather than appended to the
            // column, so that it appearing cannot move the logo.
            if (_slow)
              Positioned(
                left: kScreenPadding,
                right: kScreenPadding,
                bottom: Space.xl2,
                child: SafeArea(
                  top: false,
                  child: _SlowLaunchNotice(onRetry: _retry),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// One beat of the sequence: fades [child] in on [opacity], optionally scaling
/// it by [scale] at the same time.
///
/// Nothing fades back *out* any more. The sequence has one mark in it now, and
/// it stays; the beat that used to need a cross-dissolve is a morph inside
/// [_MarkPainter] instead.
///
/// [scale] is the scale itself, not a 0-to-1 progress: the mark's size is a
/// three-part story and only the animation that owns it can tell it. Note that
/// a hidden stage still takes up its full space - [Opacity] at zero costs
/// nothing to paint, and collapsing it would let a stage arriving late move the
/// one above it.
class _Stage extends StatelessWidget {
  const _Stage({required this.opacity, required this.child, this.scale});

  final Animation<double> opacity;
  final Animation<double>? scale;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final Animation<double>? grow = scale;

    return AnimatedBuilder(
      animation: Listenable.merge(<Listenable?>[opacity, grow]),
      builder: (BuildContext context, Widget? content) {
        final Widget faded = Opacity(
          opacity: opacity.value.clamp(0, 1),
          child: content,
        );
        return grow == null
            ? faded
            : Transform.scale(scale: grow.value, child: faded);
      },
      child: child,
    );
  }
}

/// What the splash says once it has been waiting too long to be a splash.
///
/// Deliberately not an error: the launch may still succeed, and the request may
/// still be in flight. It names the one thing the customer can act on - the
/// connection - and offers the one action that can help.
class _SlowLaunchNotice extends StatelessWidget {
  const _SlowLaunchNotice({required this.onRetry});

  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;

    return Column(
      mainAxisSize: MainAxisSize.min,
      children: <Widget>[
        Text(
          'يستغرق الاتصال وقتاً أطول من المعتاد',
          textAlign: TextAlign.center,
          style: Theme.of(context).textTheme.bodyMedium?.copyWith(
            color: colors.onPrimary.withValues(alpha: 0.9),
          ),
        ),
        const SizedBox(height: Space.sm),
        TextButton(
          onPressed: onRetry,
          style: TextButton.styleFrom(foregroundColor: colors.onPrimary),
          child: const Text('إعادة المحاولة'),
        ),
      ],
    );
  }
}

/// `تكوين الشعار` - concentric rings leaving the mark.
///
/// Five of them, staggered, each fading as it grows. The board draws them as
/// soft bands rather than hairlines and keeps them close in - the outermost one
/// barely reaches the edge of the phone - so each is painted twice: a blurred
/// band for the bloom and a thin line for its edge.
///
/// Centred on the mark rather than on the screen. The mark is not in the middle
/// of the phone once the logotype is reserving space beneath it, and rings that
/// left from the middle would visibly miss it.
class _RipplePainter extends CustomPainter {
  _RipplePainter({required this.progress, required this.ink})
    : super(repaint: progress);

  final Animation<double> progress;
  final Color ink;

  static const int _rings = 5;

  @override
  void paint(Canvas canvas, Size size) {
    final double t = progress.value;
    if (t <= 0) return;

    final Offset centre = Offset(
      size.width / 2,
      size.height / 2 + _kMarkOffsetY,
    );
    // Leaves the mark's own edge, so the first ring looks shed by the tile
    // rather than drawn through it.
    const double start = _kMarkSize / 2 + Space.sm;
    final double reach = size.width * 0.35;

    for (int i = 0; i < _rings; i++) {
      // Each ring starts later than the one before it, so they read as a
      // sequence rather than as one thick band.
      final double phase = (t - i * 0.12).clamp(0.0, 1.0);
      if (phase <= 0) continue;

      final double radius = start + reach * phase;
      final double fade = 1 - phase;

      canvas
        ..drawCircle(
          centre,
          radius,
          Paint()
            ..color = ink.withValues(alpha: 0.14 * fade)
            ..style = PaintingStyle.stroke
            ..strokeWidth = 10
            ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 8),
        )
        ..drawCircle(
          centre,
          radius,
          Paint()
            ..color = ink.withValues(alpha: 0.30 * fade)
            ..style = PaintingStyle.stroke
            ..strokeWidth = 1.2,
        );
    }
  }

  @override
  bool shouldRepaint(_RipplePainter oldDelegate) =>
      oldDelegate.ink != ink || oldDelegate.progress != progress;
}

/// `ثبات الشعار` - the light wave across the lower third.
///
/// A single sine, drawn twice - once wide and faint for the glow, once hairline
/// for the edge. It slides in from the trailing side as it fades up, which is
/// what makes it read as a sweep rather than as a line that was always there.
class _WavePainter extends CustomPainter {
  _WavePainter({required this.progress, required this.ink})
    : super(repaint: progress);

  final Animation<double> progress;
  final Color ink;

  @override
  void paint(Canvas canvas, Size size) {
    final double t = progress.value;
    if (t <= 0) return;

    final double baseline = size.height * 0.76;
    final double amplitude = size.height * 0.035;
    final double shift = size.width * (1 - t) * 0.35;

    final Path wave = Path()..moveTo(-shift, baseline);
    for (double x = 0; x <= size.width; x += 8) {
      wave.lineTo(
        x - shift,
        baseline + math.sin((x / size.width) * math.pi * 2.2) * amplitude,
      );
    }

    canvas
      ..drawPath(
        wave,
        Paint()
          ..color = ink.withValues(alpha: 0.18 * t)
          ..style = PaintingStyle.stroke
          ..strokeWidth = 16
          ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 12),
      )
      ..drawPath(
        wave,
        Paint()
          ..color = ink.withValues(alpha: 0.55 * t)
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1.5,
      );
  }

  @override
  bool shouldRepaint(_WavePainter oldDelegate) =>
      oldDelegate.ink != ink || oldDelegate.progress != progress;
}

/// The mark, anywhere between its launcher-tile form and its full bag form.
///
/// Drawn rather than shipped as an asset. The app has no asset bundle, and a
/// painted mark scales to any size and recolours for a light or dark ground
/// without a second file - which a flattened PNG of the same thing does not.
///
/// [open] is the only thing that separates the two forms, and it is continuous:
/// at 0 this is the icon on the customer's home screen, at 1 it is the logo,
/// and every value between is a real drawing rather than a dissolve.
///
/// [onDark] swaps which half is the ink: a white bag with a purple letter on the
/// splash, a purple bag with a white letter on the sign-in screen. The leaf is
/// green in both; it is the one part of the mark that is not a brand neutral.
class JackMark extends StatelessWidget {
  const JackMark({
    required this.open,
    super.key,
    this.size = 64,
    this.onDark = true,
  });

  final double size;
  final bool onDark;

  /// 0 for the tile, 1 for the bag. A plain [Animation] rather than a double so
  /// that the painter repaints off it directly and the widget does not rebuild
  /// once a frame for the length of the sequence.
  final Animation<double> open;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;

    return Semantics(
      label: 'جاك ماركت',
      image: true,
      child: SizedBox.square(
        dimension: size,
        child: CustomPaint(
          painter: _MarkPainter(
            bag: onDark ? colors.onPrimary : colors.primary,
            letter: onDark ? colors.primary : colors.onPrimary,
            open: open,
          ),
        ),
      ),
    );
  }
}

/// The mark in its finished, logo form - the shape the brand is signed with.
///
/// A [JackMark] pinned open, so there is exactly one drawing of the logo in the
/// app and the sign-in screen cannot drift from the splash.
class JackWordmark extends StatelessWidget {
  const JackWordmark({super.key, this.size = 64, this.onDark = true});

  final double size;
  final bool onDark;

  @override
  Widget build(BuildContext context) => JackMark(
    size: size,
    onDark: onDark,
    open: const AlwaysStoppedAnimation<double>(1),
  );
}

/// "JACK MARKET", the Latin logotype under the mark.
///
/// Laid out left to right even though the app is right to left: this is a
/// logotype rather than a sentence, and a mirrored wordmark is a different
/// wordmark. The Arabic name is not printed beside it because [JackWordmark]
/// already carries it for a screen reader, and saying it twice makes the splash
/// read the brand out two times running.
class JackLogotype extends StatelessWidget {
  const JackLogotype({required this.onDark, super.key, this.size = _kDefault});

  /// What the sign-in screen has always drawn it at - `headlineMedium`. Every
  /// proportion below is written against it, so that default reproduces the
  /// exact styling this widget had before it could be resized.
  static const double _kDefault = FontSizes.xl2;

  final bool onDark;

  /// The cap size of `JACK`. `MARKET` is derived from it rather than given
  /// separately: the two lines are one drawing and must scale together.
  final double size;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final Color ink = onDark ? colors.onPrimary : colors.textPrimary;
    final TextTheme text = Theme.of(context).textTheme;

    return ExcludeSemantics(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: <Widget>[
          Text(
            'JACK',
            textDirection: TextDirection.ltr,
            style: text.headlineMedium?.copyWith(
              color: ink,
              fontSize: size,
              fontWeight: FontWeight.w800,
              letterSpacing: size * (2 / _kDefault),
            ),
          ),
          const SizedBox(height: Space.xxs),
          Text(
            'MARKET',
            textDirection: TextDirection.ltr,
            style: text.titleSmall?.copyWith(
              color: ink.withValues(alpha: 0.88),
              fontSize: size * (FontSizes.base / _kDefault),
              letterSpacing: size * (7 / _kDefault),
            ),
          ),
        ],
      ),
    );
  }
}

/// The "J" with the leaf sprouting off its shoulder, filling [size].
///
/// A stroked path rather than a typeset glyph. The mark has to come out the same
/// shape at 20px in a launcher bucket and at 112 on the splash, and a font's
/// hinting at those two sizes does not give you that. It also means the letter
/// cannot change when a font does.
void _paintLetter(Canvas canvas, Size size, Color letter) {
  final double w = size.width;
  final double h = size.height;

  canvas.drawPath(
    Path()
      ..moveTo(w * 0.60, h * 0.24)
      ..lineTo(w * 0.60, h * 0.62)
      ..cubicTo(w * 0.60, h * 0.88, w * 0.28, h * 0.94, w * 0.14, h * 0.74),
    Paint()
      ..color = letter
      ..style = PaintingStyle.stroke
      ..strokeWidth = w * 0.17
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round,
  );

  // Grown off the top of the stem on the trailing side, where the reference
  // puts it. Drawn after the stem so the two overlap into one silhouette
  // instead of showing a seam.
  canvas.drawPath(
    Path()
      ..moveTo(w * 0.58, h * 0.26)
      ..cubicTo(w * 0.62, h * 0.02, w * 0.86, h * 0.00, w * 0.96, h * 0.08)
      ..cubicTo(w * 0.90, h * 0.28, w * 0.70, h * 0.34, w * 0.58, h * 0.26)
      ..close(),
    Paint()..color = _leaf,
  );
}

/// Paints the mark at any point between the launcher tile and the full bag.
///
/// The splash used to crossfade a white squircle into a white bag. Two
/// different silhouettes, two different sizes and two different letter
/// placements, all dissolving through each other at once - which is why the
/// handover read as a jump rather than as a transition.
///
/// This draws one object instead. The tile *is* the bag's body: as [open] runs
/// the body contracts into the bag's proportions, its corners tighten, the
/// glow that makes it look like an icon fades off, and the handle rises out of
/// the top. The letter is positioned as a fraction of the body rather than of
/// the canvas, so it travels with the shape instead of sliding across it - the
/// detail that makes the two forms read as the same object throughout.
///
/// The letter is painted over the filled body rather than cut out of it. On a
/// solid body the two are indistinguishable, and a real knockout would need a
/// saved layer on every frame of a screen that exists for three seconds.
class _MarkPainter extends CustomPainter {
  _MarkPainter({required this.bag, required this.letter, required this.open})
    : super(repaint: open);

  final Color bag;
  final Color letter;
  final Animation<double> open;

  /// Where the body sits in the box at each end of the morph.
  static const Rect _tile = Rect.fromLTRB(0, 0, 1, 1);
  static const Rect _bagBody = Rect.fromLTRB(0.10, 0.26, 0.90, 0.96);

  /// The letter's box as a fraction of the *body*, taken from the proportions
  /// the bag was already drawn with. Expressed this way it needs no second
  /// value for the tile.
  static const Rect _letterInBody = Rect.fromLTWH(0.20, 0.143, 0.625, 0.714);

  @override
  void paint(Canvas canvas, Size size) {
    final double t = open.value.clamp(0.0, 1.0);
    final double w = size.width;
    final double h = size.height;

    final Rect unit = Rect.lerp(_tile, _bagBody, t)!;
    final Rect body = Rect.fromLTRB(
      unit.left * w,
      unit.top * h,
      unit.right * w,
      unit.bottom * h,
    );
    final RRect rounded = RRect.fromRectAndRadius(
      body,
      Radius.circular(ui.lerpDouble(w * 0.26, w * 0.22, t)!),
    );

    // The icon form sits in a halo, the way a launcher tile does against a
    // wallpaper. The logo form does not, so it fades out as the bag appears.
    if (t < 1) {
      canvas.drawRRect(
        rounded,
        Paint()
          ..color = bag.withValues(alpha: 0.40 * (1 - t))
          ..maskFilter = MaskFilter.blur(BlurStyle.normal, w * 0.12),
      );
    }

    // Drawn before the body so the body's corner radius covers the join, and
    // lifted into place rather than merely faded in - a handle that materialises
    // in position looks pasted on.
    if (t > 0) {
      canvas.drawArc(
        Rect.fromLTWH(
          w * 0.30,
          h * 0.08 + (1 - t) * h * 0.14,
          w * 0.40,
          h * 0.34,
        ),
        math.pi,
        math.pi,
        false,
        Paint()
          ..color = bag.withValues(alpha: t)
          ..style = PaintingStyle.stroke
          ..strokeWidth = w * 0.075
          ..strokeCap = StrokeCap.round,
      );
    }

    canvas
      ..drawRRect(rounded, Paint()..color = bag)
      ..save()
      ..translate(
        body.left + _letterInBody.left * body.width,
        body.top + _letterInBody.top * body.height,
      );
    _paintLetter(
      canvas,
      Size(
        _letterInBody.width * body.width,
        _letterInBody.height * body.height,
      ),
      letter,
    );
    canvas.restore();
  }

  @override
  bool shouldRepaint(_MarkPainter oldDelegate) =>
      oldDelegate.bag != bag ||
      oldDelegate.letter != letter ||
      oldDelegate.open != open;
}
