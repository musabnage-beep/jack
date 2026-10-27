/// The design tokens for the driver app.
///
/// These deliberately diverge from `packages/tokens`, which is purple and still
/// dresses the customer app and both dashboards. The driver app is Jack Market
/// green: it is a tool for staff rather than a storefront, it is the only Jack
/// surface a driver ever sees, and a driver glancing at a phone on a motorbike
/// should know from the colour alone which app is open.
///
/// Within this file the greens are one family on purpose. They are separated by
/// weight and by surface rather than by hue, because a driver reading a screen
/// in direct sun resolves "filled or tinted" far sooner than "which green".
library;

import 'package:flutter/widgets.dart';

/// Raw brand values. Nothing outside this file should reference these directly;
/// widgets read [JackColors] instead, which names roles rather than colours.
abstract final class Palette {
  static const Color white = Color(0xFFFFFFFF);
  static const Color softBackground = Color(0xFFF4F7F5);

  /// The button green. Every forward action in a delivery wears this.
  ///
  /// Sampled from the reference designs, and deeper than the Tailwind green it
  /// replaced (`#16A34A`). That is not only a brand match: white on the old
  /// value measured 3.3:1, white on this one measures 4.9:1, so the label on
  /// the one control a driver presses while standing in the sun now clears
  /// 4.5:1 instead of missing it.
  static const Color primaryGreen = Color(0xFF02833F);
  static const Color primaryGreenPressed = Color(0xFF016B33);

  /// The header green. App bars, the home banner and the account banner are
  /// filled with it, which is what makes a Jack screen recognisable at a
  /// glance from a pocket.
  static const Color brandGreenDark = Color(0xFF014E34);
  static const Color brandGreenDarker = Color(0xFF013825);

  /// The soft green the references use behind totals and settled figures.
  static const Color brandGreenSurface = Color(0xFFE3F8EA);

  static const Color darkText = Color(0xFF16211C);
  static const Color secondaryText = Color(0xFF5F6B64);
  static const Color warning = Color(0xFFF59E0B);
  static const Color error = Color(0xFFDC2626);

  /// Deliberately the deeper green, not [primaryGreen]. A delivered badge sits
  /// inches from a green action button, and "this is done" must not read as
  /// "press this".
  static const Color success = Color(0xFF15803D);

  /// Neutrals carry a faint green cast so a white card on the page background
  /// does not look like a colour mistake beside the brand.
  static const Color neutral50 = Color(0xFFFAFBFA);
  static const Color neutral100 = Color(0xFFF1F4F2);
  static const Color neutral200 = Color(0xFFE2E7E4);
  static const Color neutral300 = Color(0xFFCBD3CE);
  static const Color neutral400 = Color(0xFFA3AEA8);
  static const Color neutral500 = Color(0xFF78857E);
  static const Color neutral600 = Color(0xFF5F6B64);
  static const Color neutral700 = Color(0xFF46504A);
  static const Color neutral800 = Color(0xFF2B332E);
  static const Color neutral900 = Color(0xFF16211C);

  static const Color successSurface = Color(0xFFDCF3E4);
  static const Color warningSurface = Color(0xFFFEF3E2);
  static const Color errorSurface = Color(0xFFFDECEC);
  static const Color infoSurface = Color(0xFFE8F6EC);

  /// Used when a status colour has to carry text on its own tinted surface.
  /// [warning] and [error] are the brand values and do not clear 4.5:1 as text;
  /// these darker cousins do. [success] is already dark enough to be its own.
  static const Color successStrong = Color(0xFF0F6B32);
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
