/// The design tokens, mirrored from `packages/tokens`.
///
/// The dashboards read those values through Tailwind; Dart cannot, so they are
/// transcribed here. The values must stay identical to the customer app's copy -
/// a purple that is one shade off on one of the two phones is the kind of drift
/// nobody reports and everybody notices.
library;

import 'package:flutter/widgets.dart';

/// Raw brand values. Nothing outside this file should reference these directly;
/// widgets read [JackColors] instead, which names roles rather than colours.
abstract final class Palette {
  static const Color white = Color(0xFFFFFFFF);
  static const Color softBackground = Color(0xFFF8F6FC);
  static const Color primaryPurple = Color(0xFF6D28D9);
  static const Color secondaryPurple = Color(0xFF7C3AED);
  static const Color lavender = Color(0xFFA78BFA);
  static const Color lightLavender = Color(0xFFEDE9FE);
  static const Color darkText = Color(0xFF171322);
  static const Color secondaryText = Color(0xFF6B6575);
  static const Color success = Color(0xFF16A34A);
  static const Color warning = Color(0xFFF59E0B);
  static const Color error = Color(0xFFDC2626);

  static const Color neutral50 = Color(0xFFFAFAFB);
  static const Color neutral100 = Color(0xFFF2F1F5);
  static const Color neutral200 = Color(0xFFE4E2E9);
  static const Color neutral300 = Color(0xFFCFCCD6);
  static const Color neutral400 = Color(0xFFA8A3B2);
  static const Color neutral500 = Color(0xFF807A8C);
  static const Color neutral600 = Color(0xFF5C5768);
  static const Color neutral700 = Color(0xFF413D4B);
  static const Color neutral800 = Color(0xFF2A2733);
  static const Color neutral900 = Color(0xFF171322);

  static const Color successSurface = Color(0xFFE8F6EC);
  static const Color warningSurface = Color(0xFFFEF3E2);
  static const Color errorSurface = Color(0xFFFDECEC);
  static const Color infoSurface = Color(0xFFEDE9FE);

  /// Used when a status colour has to carry text on its own tinted surface.
  /// [success], [warning] and [error] are the brand values and do not clear
  /// 4.5:1 as text; these darker cousins do.
  static const Color successStrong = Color(0xFF12803B);
  static const Color warningStrong = Color(0xFF8A5200);
  static const Color errorStrong = Color(0xFFB91C1C);
}

/// The 4/8pt scale. Mirrors `packages/tokens/src/layout.ts`.
abstract final class Space {
  static const double xxs = 2;
  static const double xs = 4;
  static const double sm = 8;
  static const double md = 12;
  static const double lg = 16;
  static const double xl = 20;
  static const double xl2 = 24;
  static const double xl3 = 32;
  static const double xl4 = 40;
  static const double xl5 = 48;
  static const double xl6 = 64;
}

abstract final class Radii {
  static const double sm = 8;
  static const double md = 12;
  static const double lg = 16;
  static const double xl = 20;
  static const double xl2 = 24;
  static const double pill = 999;

  static const BorderRadius cardRadius = BorderRadius.all(Radius.circular(lg));
  static const BorderRadius fieldRadius = BorderRadius.all(Radius.circular(md));
  static const BorderRadius sheetRadius = BorderRadius.vertical(
    top: Radius.circular(xl2),
  );
}

/// iOS asks for 44pt and Android for 48dp; the larger one wins.
///
/// The driver app leans on the larger [ControlHeight.lg] for anything that
/// reports a delivery step, because the person pressing it is standing in the
/// sun, one-handed, often wearing a glove.
const double kMinTouchTarget = 48;
const double kMinTouchGap = 8;

abstract final class ControlHeight {
  static const double sm = 36;
  static const double md = 48;
  static const double lg = 56;
}

/// The screen's horizontal breathing room, used by every scrollable body so
/// content lines up from one route to the next.
const double kScreenPadding = Space.lg;
