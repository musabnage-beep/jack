import 'package:flutter/material.dart';

import 'tokens.dart';

/// The semantic colour roles, mirrored from `lightSemanticColors` /
/// `darkSemanticColors` in `packages/tokens`.
///
/// Material's own [ColorScheme] is filled in beside this, but it cannot express
/// the roles this product actually uses - `surfaceMuted`, `borderStrong`,
/// `successSurface`, `skeleton` - without abusing unrelated slots. So the roles
/// live here as a [ThemeExtension] and `ColorScheme` carries the subset Material
/// widgets read for themselves.
@immutable
class JackColors extends ThemeExtension<JackColors> {
  const JackColors({
    required this.background,
    required this.backgroundSoft,
    required this.surface,
    required this.surfaceMuted,
    required this.primary,
    required this.primaryPressed,
    required this.primaryDisabled,
    required this.onPrimary,
    required this.primarySurface,
    required this.onPrimarySurface,
    required this.secondary,
    required this.accent,
    required this.brandGradientTop,
    required this.brandGradientBottom,
    required this.textPrimary,
    required this.textSecondary,
    required this.textTertiary,
    required this.textDisabled,
    required this.border,
    required this.borderStrong,
    required this.divider,
    required this.focusRing,
    required this.success,
    required this.onSuccess,
    required this.successSurface,
    required this.warning,
    required this.onWarning,
    required this.warningSurface,
    required this.error,
    required this.onError,
    required this.errorSurface,
    required this.info,
    required this.onInfo,
    required this.infoSurface,
    required this.overlay,
    required this.skeleton,
  });

  final Color background;
  final Color backgroundSoft;
  final Color surface;
  final Color surfaceMuted;

  final Color primary;
  final Color primaryPressed;
  final Color primaryDisabled;
  final Color onPrimary;
  final Color primarySurface;
  final Color onPrimarySurface;
  final Color secondary;

  /// Decorative only. Lavender fails 4.5:1 on white, so it is never text.
  final Color accent;

  /// The splash fill. Identical in both themes, and deliberately so: the opening
  /// screen is brand chrome rather than a surface, and a customer who has set
  /// their phone to dark mode has not asked for a different logo. It lives here
  /// anyway so that no widget ever reaches past [JackColors] into [Palette].
  final Color brandGradientTop;
  final Color brandGradientBottom;

  final Color textPrimary;
  final Color textSecondary;
  final Color textTertiary;
  final Color textDisabled;

  /// A hairline between rows. Not required to be perceivable on its own.
  final Color border;

  /// A boundary the eye must actually find: input outlines, selected chips.
  /// Clears 3:1.
  final Color borderStrong;

  final Color divider;
  final Color focusRing;

  final Color success;
  final Color onSuccess;
  final Color successSurface;
  final Color warning;
  final Color onWarning;
  final Color warningSurface;
  final Color error;
  final Color onError;
  final Color errorSurface;
  final Color info;
  final Color onInfo;
  final Color infoSurface;

  final Color overlay;
  final Color skeleton;

  static const JackColors light = JackColors(
    background: Palette.white,
    backgroundSoft: Palette.softBackground,
    surface: Palette.white,
    surfaceMuted: Palette.neutral50,
    primary: Palette.primaryPurple,
    primaryPressed: Color(0xFF4C1D95),
    primaryDisabled: Palette.neutral200,
    onPrimary: Palette.white,
    primarySurface: Palette.lightLavender,
    onPrimarySurface: Color(0xFF4C1D95),
    secondary: Palette.secondaryPurple,
    accent: Palette.lavender,
    brandGradientTop: Palette.brandGradientTop,
    brandGradientBottom: Palette.brandGradientBottom,
    textPrimary: Palette.darkText,
    textSecondary: Palette.secondaryText,
    textTertiary: Palette.neutral500,
    textDisabled: Palette.neutral400,
    border: Palette.neutral200,
    borderStrong: Palette.neutral500,
    divider: Palette.neutral200,
    focusRing: Palette.secondaryPurple,
    success: Palette.successStrong,
    onSuccess: Palette.white,
    successSurface: Palette.successSurface,
    warning: Palette.warningStrong,
    onWarning: Palette.white,
    warningSurface: Palette.warningSurface,
    error: Palette.errorStrong,
    onError: Palette.white,
    errorSurface: Palette.errorSurface,
    info: Palette.primaryPurple,
    onInfo: Palette.white,
    infoSurface: Palette.infoSurface,
    overlay: Color(0x7A171322),
    skeleton: Palette.neutral100,
  );

  /// Not an inversion. A flipped palette turns a 4.5:1 pairing into whatever it
  /// happens to become; these are the tonal variants the token package asserts
  /// contrast on separately.
  static const JackColors dark = JackColors(
    background: Color(0xFF121016),
    backgroundSoft: Color(0xFF17141D),
    surface: Color(0xFF1D1926),
    surfaceMuted: Color(0xFF241F2F),
    primary: Color(0xFFB79CF7),
    primaryPressed: Color(0xFFA78BFA),
    primaryDisabled: Color(0xFF3A3348),
    onPrimary: Color(0xFF1B1226),
    primarySurface: Color(0xFF2E2544),
    onPrimarySurface: Color(0xFFDDD1FB),
    secondary: Color(0xFFA78BFA),
    accent: Color(0xFFC4B0F9),
    brandGradientTop: Palette.brandGradientTop,
    brandGradientBottom: Palette.brandGradientBottom,
    textPrimary: Color(0xFFF4F2F8),
    textSecondary: Color(0xFFB9B3C6),
    textTertiary: Color(0xFF918AA1),
    textDisabled: Color(0xFF6A6479),
    border: Color(0xFF332D42),
    borderStrong: Color(0xFF6E6684),
    divider: Color(0xFF332D42),
    focusRing: Color(0xFFC4B0F9),
    success: Color(0xFF4ADE80),
    onSuccess: Color(0xFF0A2814),
    successSurface: Color(0xFF16301F),
    warning: Color(0xFFFBBF24),
    onWarning: Color(0xFF2A1B00),
    warningSurface: Color(0xFF33260C),
    error: Color(0xFFF87171),
    onError: Color(0xFF2C0A0A),
    errorSurface: Color(0xFF361A1A),
    info: Color(0xFFB79CF7),
    onInfo: Color(0xFF1B1226),
    infoSurface: Color(0xFF2E2544),
    overlay: Color(0xA3000000),
    skeleton: Color(0xFF241F2F),
  );

  @override
  JackColors copyWith({
    Color? background,
    Color? backgroundSoft,
    Color? surface,
    Color? surfaceMuted,
    Color? primary,
    Color? primaryPressed,
    Color? primaryDisabled,
    Color? onPrimary,
    Color? primarySurface,
    Color? onPrimarySurface,
    Color? secondary,
    Color? accent,
    Color? brandGradientTop,
    Color? brandGradientBottom,
    Color? textPrimary,
    Color? textSecondary,
    Color? textTertiary,
    Color? textDisabled,
    Color? border,
    Color? borderStrong,
    Color? divider,
    Color? focusRing,
    Color? success,
    Color? onSuccess,
    Color? successSurface,
    Color? warning,
    Color? onWarning,
    Color? warningSurface,
    Color? error,
    Color? onError,
    Color? errorSurface,
    Color? info,
    Color? onInfo,
    Color? infoSurface,
    Color? overlay,
    Color? skeleton,
  }) => JackColors(
    background: background ?? this.background,
    backgroundSoft: backgroundSoft ?? this.backgroundSoft,
    surface: surface ?? this.surface,
    surfaceMuted: surfaceMuted ?? this.surfaceMuted,
    primary: primary ?? this.primary,
    primaryPressed: primaryPressed ?? this.primaryPressed,
    primaryDisabled: primaryDisabled ?? this.primaryDisabled,
    onPrimary: onPrimary ?? this.onPrimary,
    primarySurface: primarySurface ?? this.primarySurface,
    onPrimarySurface: onPrimarySurface ?? this.onPrimarySurface,
    secondary: secondary ?? this.secondary,
    accent: accent ?? this.accent,
    brandGradientTop: brandGradientTop ?? this.brandGradientTop,
    brandGradientBottom: brandGradientBottom ?? this.brandGradientBottom,
    textPrimary: textPrimary ?? this.textPrimary,
    textSecondary: textSecondary ?? this.textSecondary,
    textTertiary: textTertiary ?? this.textTertiary,
    textDisabled: textDisabled ?? this.textDisabled,
    border: border ?? this.border,
    borderStrong: borderStrong ?? this.borderStrong,
    divider: divider ?? this.divider,
    focusRing: focusRing ?? this.focusRing,
    success: success ?? this.success,
    onSuccess: onSuccess ?? this.onSuccess,
    successSurface: successSurface ?? this.successSurface,
    warning: warning ?? this.warning,
    onWarning: onWarning ?? this.onWarning,
    warningSurface: warningSurface ?? this.warningSurface,
    error: error ?? this.error,
    onError: onError ?? this.onError,
    errorSurface: errorSurface ?? this.errorSurface,
    info: info ?? this.info,
    onInfo: onInfo ?? this.onInfo,
    infoSurface: infoSurface ?? this.infoSurface,
    overlay: overlay ?? this.overlay,
    skeleton: skeleton ?? this.skeleton,
  );

  @override
  JackColors lerp(ThemeExtension<JackColors>? other, double t) {
    if (other is! JackColors) return this;
    return JackColors(
      background: Color.lerp(background, other.background, t)!,
      backgroundSoft: Color.lerp(backgroundSoft, other.backgroundSoft, t)!,
      surface: Color.lerp(surface, other.surface, t)!,
      surfaceMuted: Color.lerp(surfaceMuted, other.surfaceMuted, t)!,
      primary: Color.lerp(primary, other.primary, t)!,
      primaryPressed: Color.lerp(primaryPressed, other.primaryPressed, t)!,
      primaryDisabled: Color.lerp(primaryDisabled, other.primaryDisabled, t)!,
      onPrimary: Color.lerp(onPrimary, other.onPrimary, t)!,
      primarySurface: Color.lerp(primarySurface, other.primarySurface, t)!,
      onPrimarySurface: Color.lerp(
        onPrimarySurface,
        other.onPrimarySurface,
        t,
      )!,
      secondary: Color.lerp(secondary, other.secondary, t)!,
      accent: Color.lerp(accent, other.accent, t)!,
      brandGradientTop: Color.lerp(
        brandGradientTop,
        other.brandGradientTop,
        t,
      )!,
      brandGradientBottom: Color.lerp(
        brandGradientBottom,
        other.brandGradientBottom,
        t,
      )!,
      textPrimary: Color.lerp(textPrimary, other.textPrimary, t)!,
      textSecondary: Color.lerp(textSecondary, other.textSecondary, t)!,
      textTertiary: Color.lerp(textTertiary, other.textTertiary, t)!,
      textDisabled: Color.lerp(textDisabled, other.textDisabled, t)!,
      border: Color.lerp(border, other.border, t)!,
      borderStrong: Color.lerp(borderStrong, other.borderStrong, t)!,
      divider: Color.lerp(divider, other.divider, t)!,
      focusRing: Color.lerp(focusRing, other.focusRing, t)!,
      success: Color.lerp(success, other.success, t)!,
      onSuccess: Color.lerp(onSuccess, other.onSuccess, t)!,
      successSurface: Color.lerp(successSurface, other.successSurface, t)!,
      warning: Color.lerp(warning, other.warning, t)!,
      onWarning: Color.lerp(onWarning, other.onWarning, t)!,
      warningSurface: Color.lerp(warningSurface, other.warningSurface, t)!,
      error: Color.lerp(error, other.error, t)!,
      onError: Color.lerp(onError, other.onError, t)!,
      errorSurface: Color.lerp(errorSurface, other.errorSurface, t)!,
      info: Color.lerp(info, other.info, t)!,
      onInfo: Color.lerp(onInfo, other.onInfo, t)!,
      infoSurface: Color.lerp(infoSurface, other.infoSurface, t)!,
      overlay: Color.lerp(overlay, other.overlay, t)!,
      skeleton: Color.lerp(skeleton, other.skeleton, t)!,
    );
  }
}

extension JackColorsX on BuildContext {
  /// The palette for the current theme.
  ///
  /// Non-null by construction: both themes register the extension, and a screen
  /// that could not find it would be rendering outside the app's own
  /// [MaterialApp], which is not a state worth branching on at every call site.
  JackColors get colors => Theme.of(this).extension<JackColors>()!;
}
