/// The type scale, mirrored from `packages/tokens/src/typography.ts`.
///
/// No font family is named. The dashboards load IBM Plex Sans Arabic from a web
/// font; bundling it here would add roughly a megabyte per weight to the APK for
/// a script both platforms already render well natively - and a downloaded font
/// would leave the first paint of an Arabic UI in a fallback face.
library;

import 'package:flutter/material.dart';

abstract final class FontSizes {
  static const double xs = 12;
  static const double sm = 14;
  static const double base = 16;
  static const double md = 18;
  static const double lg = 20;
  static const double xl = 24;
  static const double xl2 = 28;
  static const double xl3 = 32;
  static const double xl4 = 40;
}

/// Flutter takes line height as a multiple of the font size, which is the same
/// unitless ratio the token package uses.
abstract final class LineHeights {
  static const double tight = 1.25;
  static const double snug = 1.4;
  static const double normal = 1.5;
  static const double relaxed = 1.65;
}

/// Maps the token names onto Material's slots so that stock widgets - dialogs,
/// snackbars, list tiles - inherit the scale without being restyled one by one.
TextTheme buildTextTheme(Color primary, Color secondary) {
  TextStyle style(
    double size,
    FontWeight weight,
    double height, {
    double letterSpacing = 0,
    Color? color,
  }) => TextStyle(
    fontSize: size,
    fontWeight: weight,
    height: height,
    letterSpacing: letterSpacing,
    color: color ?? primary,
  );

  return TextTheme(
    displayLarge: style(
      FontSizes.xl4,
      FontWeight.w700,
      LineHeights.tight,
      letterSpacing: -0.4,
    ),
    displayMedium: style(
      FontSizes.xl3,
      FontWeight.w700,
      LineHeights.tight,
      letterSpacing: -0.4,
    ),
    displaySmall: style(FontSizes.xl2, FontWeight.w700, LineHeights.snug),
    headlineMedium: style(FontSizes.xl2, FontWeight.w700, LineHeights.snug),
    headlineSmall: style(FontSizes.xl, FontWeight.w600, LineHeights.snug),
    titleLarge: style(FontSizes.lg, FontWeight.w600, LineHeights.snug),
    titleMedium: style(FontSizes.md, FontWeight.w600, LineHeights.normal),
    titleSmall: style(FontSizes.base, FontWeight.w600, LineHeights.normal),
    bodyLarge: style(FontSizes.md, FontWeight.w400, LineHeights.relaxed),
    bodyMedium: style(FontSizes.base, FontWeight.w400, LineHeights.normal),
    bodySmall: style(
      FontSizes.sm,
      FontWeight.w400,
      LineHeights.normal,
      color: secondary,
    ),
    labelLarge: style(FontSizes.base, FontWeight.w600, LineHeights.tight),
    labelMedium: style(FontSizes.sm, FontWeight.w500, LineHeights.snug),
    labelSmall: style(
      FontSizes.xs,
      FontWeight.w500,
      LineHeights.snug,
      letterSpacing: 0.4,
      color: secondary,
    ),
  );
}

/// Order numbers, amounts and the OTP field.
///
/// Tabular figures keep a column of totals aligned and stop a six-digit code
/// from visibly reflowing as it is typed.
const List<FontFeature> tabularFigures = <FontFeature>[
  FontFeature.tabularFigures(),
];
