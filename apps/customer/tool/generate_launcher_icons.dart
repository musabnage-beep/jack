// Renders the launcher icon from the same geometry the splash screen paints,
// so the icon the customer taps and the mark that greets them are one drawing
// rather than two that drift apart.
//
// Run from `apps/customer`:
//
//     flutter test tool/generate_launcher_icons.dart
//
// It is a test only because that is the cheapest way to get a real Skia canvas
// and `Picture.toImage` on the desktop. It lives in `tool/` rather than `test/`
// so CI does not run it: it writes files, and a test that writes files into the
// source tree is a test that fails the moment the tree is read-only.
//
// The letter is a stroked path, not a `TextPainter`. The font `flutter test`
// ships gives every glyph a full em, so a typeset "J" here would come out
// mispositioned and the icon would not match the splash at all.

import 'dart:io';
import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

const Color _gradientTop = Color(0xFF6630C6);
const Color _gradientBottom = Color(0xFF552EB2);
const Color _ink = Color(0xFFFFFFFF);
const Color _letter = Color(0xFF6630C6);
const Color _leaf = Color(0xFF45C16C);

/// Legacy square icons, keyed by the density bucket that holds them.
///
/// Android asks for 48dp; these are that at each density. There is no
/// `mipmap-ldpi` in the project, so there is none here.
const Map<String, int> _legacy = <String, int>{
  'mipmap-mdpi': 48,
  'mipmap-hdpi': 72,
  'mipmap-xhdpi': 96,
  'mipmap-xxhdpi': 144,
  'mipmap-xxxhdpi': 192,
};

/// Adaptive-icon foregrounds: 108dp, of which only the middle 72dp is
/// guaranteed visible once the launcher applies its mask.
const Map<String, int> _foreground = <String, int>{
  'mipmap-mdpi': 108,
  'mipmap-hdpi': 162,
  'mipmap-xhdpi': 216,
  'mipmap-xxhdpi': 324,
  'mipmap-xxxhdpi': 432,
};

/// Every filename `AppIcon.appiconset/Contents.json` names, at its pixel size.
///
/// iOS does no scaling of its own, and a missing or wrong-sized file is an App
/// Store upload rejection rather than a blurry icon. The 1024 master must also
/// be fully opaque - which the gradient makes it, so nothing special is needed.
const Map<String, int> _iosIcons = <String, int>{
  'Icon-App-20x20@1x.png': 20,
  'Icon-App-20x20@2x.png': 40,
  'Icon-App-20x20@3x.png': 60,
  'Icon-App-29x29@1x.png': 29,
  'Icon-App-29x29@2x.png': 58,
  'Icon-App-29x29@3x.png': 87,
  'Icon-App-40x40@1x.png': 40,
  'Icon-App-40x40@2x.png': 80,
  'Icon-App-40x40@3x.png': 120,
  'Icon-App-60x60@2x.png': 120,
  'Icon-App-60x60@3x.png': 180,
  'Icon-App-76x76@1x.png': 76,
  'Icon-App-76x76@2x.png': 152,
  'Icon-App-83.5x83.5@2x.png': 167,
  'Icon-App-1024x1024@1x.png': 1024,
};

void main() {
  testWidgets('writes the launcher icons for both apps', (
    WidgetTester tester,
  ) async {
    // Every raster here runs inside `runAsync`. `Picture.toImage` completes on
    // the real zone via the raster thread, and the fake-async zone a test body
    // normally runs in never delivers that completion - the await simply hangs
    // until the ten-minute test timeout fires.
    await tester.runAsync(() async {
      for (final String app in <String>['customer', 'driver']) {
        final Directory res = Directory('../$app/android/app/src/main/res');
        if (!res.existsSync()) {
          fail('no res directory for $app at ${res.path}');
        }

        for (final MapEntry<String, int> bucket in _legacy.entries) {
          await _write(
            File('${res.path}/${bucket.key}/ic_launcher.png'),
            bucket.value,
            _paintFullIcon,
          );
        }
        for (final MapEntry<String, int> bucket in _foreground.entries) {
          await _write(
            File('${res.path}/${bucket.key}/ic_launcher_foreground.png'),
            bucket.value,
            _paintForeground,
          );
        }

        final Directory appIcon = Directory(
          '../$app/ios/Runner/Assets.xcassets/AppIcon.appiconset',
        );
        if (appIcon.existsSync()) {
          for (final MapEntry<String, int> icon in _iosIcons.entries) {
            await _write(
              File('${appIcon.path}/${icon.key}'),
              icon.value,
              _paintFullIcon,
            );
          }
        }
      }
    });
  });
}

Future<void> _write(
  File target,
  int size,
  void Function(Canvas, double) paint,
) async {
  final ui.PictureRecorder recorder = ui.PictureRecorder();
  paint(Canvas(recorder), size.toDouble());
  final ui.Image image = await recorder.endRecording().toImage(size, size);
  final ByteData? png = await image.toByteData(format: ui.ImageByteFormat.png);
  image.dispose();

  target.parent.createSync(recursive: true);
  target.writeAsBytesSync(png!.buffer.asUint8List());
}

/// The whole icon: brand gradient, with the mark sized to sit inside the
/// rounding every launcher applies to a legacy icon.
void _paintFullIcon(Canvas canvas, double size) {
  canvas.drawRect(
    Rect.fromLTWH(0, 0, size, size),
    Paint()
      ..shader = const LinearGradient(
        begin: Alignment.topCenter,
        end: Alignment.bottomCenter,
        colors: <Color>[_gradientTop, _gradientBottom],
      ).createShader(Rect.fromLTWH(0, 0, size, size)),
  );
  _paintMark(canvas, size, extent: size * 0.60);
}

/// The adaptive foreground: the mark alone on transparency, confined to the
/// 72-of-108dp safe zone so no launcher mask can clip the handle off.
void _paintForeground(Canvas canvas, double size) {
  _paintMark(canvas, size, extent: size * (72 / 108) * 0.76);
}

/// The bag with the letter set into it, centred in a [size] square.
///
/// The proportions are lifted from `_BagPainter` in `splash_screen.dart`.
void _paintMark(Canvas canvas, double size, {required double extent}) {
  final double left = (size - extent) / 2;
  final double top = (size - extent) / 2;
  canvas.save();
  canvas.translate(left, top);

  final double w = extent;
  final double h = extent;

  canvas.drawArc(
    Rect.fromLTWH(w * 0.30, h * 0.08, w * 0.40, h * 0.34),
    math.pi,
    math.pi,
    false,
    Paint()
      ..color = _ink
      ..style = PaintingStyle.stroke
      ..strokeWidth = w * 0.075
      ..strokeCap = StrokeCap.round,
  );

  canvas.drawRRect(
    RRect.fromRectAndRadius(
      Rect.fromLTRB(w * 0.10, h * 0.26, w * 0.90, h * 0.96),
      Radius.circular(w * 0.22),
    ),
    Paint()..color = _ink,
  );

  // The letter, as a stem that hooks left at the foot. Drawn inside the bag
  // body (y 0.26..0.96), centred on y 0.61 like the typeset version was.
  final Path j = Path()
    ..moveTo(w * 0.60, h * 0.40)
    ..lineTo(w * 0.60, h * 0.68)
    ..cubicTo(w * 0.60, h * 0.83, w * 0.46, h * 0.88, w * 0.37, h * 0.80);

  canvas.drawPath(
    j,
    Paint()
      ..color = _letter
      ..style = PaintingStyle.stroke
      ..strokeWidth = w * 0.11
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round,
  );

  // The leaf, off the stem's top-right shoulder, same shape as `_paintLetter`
  // in splash_screen.dart. It matters here and not only there: from Android 12
  // the system's starting window *is* the launcher icon on a flat brand colour,
  // so this drawing is literally the storyboard's second frame, `ظهور الأيقونة`
  // - and that frame has a leaf. Without it the sequence loses the leaf at the
  // handover into Flutter and grows it back, which is the kind of discontinuity
  // the whole retime was for.
  //
  // The letter here is squatter than the splash's (stem 0.40..0.80 against
  // 0.24..0.88 of its box), so the leaf is the same curve at 0.8 scale rather
  // than a straight copy of those coordinates - at full size it would push up
  // through the bag's mouth and collide with the handle. It cannot go much
  // under that either: the first attempt at 0.6 reads as a green dot once the
  // icon is down at 48dp, not as a leaf.
  canvas.drawPath(
    Path()
      ..moveTo(w * 0.575, h * 0.420)
      ..cubicTo(
        w * 0.591,
        h * 0.266,
        w * 0.687,
        h * 0.254,
        w * 0.727,
        h * 0.305,
      )
      ..cubicTo(
        w * 0.703,
        h * 0.433,
        w * 0.623,
        h * 0.471,
        w * 0.575,
        h * 0.420,
      )
      ..close(),
    Paint()..color = _leaf,
  );

  canvas.restore();
}
