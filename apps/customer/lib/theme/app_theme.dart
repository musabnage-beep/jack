import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'colors.dart';
import 'tokens.dart';
import 'typography.dart';

/// The app's two themes.
///
/// Everything here is derived from [JackColors] rather than from
/// `ColorScheme.fromSeed`. A seed generates a tonal palette that is *close* to
/// the brand purple and not equal to it, which is precisely the drift the exact
/// hex values in the brand direction exist to prevent.
abstract final class AppTheme {
  static ThemeData light() => _build(JackColors.light, Brightness.light);
  static ThemeData dark() => _build(JackColors.dark, Brightness.dark);

  static ThemeData _build(JackColors c, Brightness brightness) {
    final TextTheme text = buildTextTheme(c.textPrimary, c.textSecondary);

    return ThemeData(
      useMaterial3: true,
      brightness: brightness,
      // The page is the *soft* background, not white. `surface` is also white in
      // the light theme, so a white page made every card, sheet and list tile a
      // white rectangle on a white rectangle, separated by nothing but a
      // hairline border - which is the single reason the app read as flat. The
      // soft tint costs one shade and gives every elevated thing an edge.
      scaffoldBackgroundColor: c.backgroundSoft,
      canvasColor: c.backgroundSoft,
      splashFactory: InkSparkle.splashFactory,
      extensions: <ThemeExtension<dynamic>>[c],
      colorScheme: ColorScheme(
        brightness: brightness,
        primary: c.primary,
        onPrimary: c.onPrimary,
        primaryContainer: c.primarySurface,
        onPrimaryContainer: c.onPrimarySurface,
        secondary: c.secondary,
        onSecondary: c.onPrimary,
        secondaryContainer: c.primarySurface,
        onSecondaryContainer: c.onPrimarySurface,
        error: c.error,
        onError: c.onError,
        errorContainer: c.errorSurface,
        onErrorContainer: c.error,
        surface: c.surface,
        onSurface: c.textPrimary,
        surfaceContainerHighest: c.surfaceMuted,
        onSurfaceVariant: c.textSecondary,
        outline: c.borderStrong,
        outlineVariant: c.border,
        shadow: const Color(0xFF171322),
        scrim: c.overlay,
        inverseSurface: c.textPrimary,
        onInverseSurface: c.background,
        inversePrimary: c.accent,
      ),
      textTheme: text,
      appBarTheme: AppBarTheme(
        backgroundColor: c.surface,
        foregroundColor: c.textPrimary,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        scrolledUnderElevation: 0,
        centerTitle: true,
        titleTextStyle: text.titleLarge,
        systemOverlayStyle: brightness == Brightness.light
            ? SystemUiOverlayStyle.dark
            : SystemUiOverlayStyle.light,
      ),
      dividerTheme: DividerThemeData(color: c.divider, thickness: 1, space: 1),
      cardTheme: CardThemeData(
        color: c.surface,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: Radii.cardRadius,
          side: BorderSide(color: c.border),
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          backgroundColor: c.primary,
          foregroundColor: c.onPrimary,
          disabledBackgroundColor: c.primaryDisabled,
          disabledForegroundColor: c.textDisabled,
          minimumSize: const Size.fromHeight(ControlHeight.md),
          textStyle: text.labelLarge,
          shape: const RoundedRectangleBorder(borderRadius: Radii.fieldRadius),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: c.primary,
          disabledForegroundColor: c.textDisabled,
          minimumSize: const Size.fromHeight(ControlHeight.md),
          side: BorderSide(color: c.borderStrong),
          textStyle: text.labelLarge,
          shape: const RoundedRectangleBorder(borderRadius: Radii.fieldRadius),
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          foregroundColor: c.primary,
          // Even a bare text button has to be reachable by a thumb.
          minimumSize: const Size(kMinTouchTarget, kMinTouchTarget),
          textStyle: text.labelLarge,
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: c.surfaceMuted,
        contentPadding: const EdgeInsets.symmetric(
          horizontal: Space.lg,
          vertical: Space.lg,
        ),
        hintStyle: text.bodyMedium?.copyWith(color: c.textTertiary),
        labelStyle: text.labelMedium?.copyWith(color: c.textSecondary),
        // A validation message is the one place the error colour must be read
        // as text, so it uses the strong variant rather than the brand red.
        errorStyle: text.bodySmall?.copyWith(color: c.error),
        border: OutlineInputBorder(
          borderRadius: Radii.fieldRadius,
          borderSide: BorderSide(color: c.border),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: Radii.fieldRadius,
          borderSide: BorderSide(color: c.border),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: Radii.fieldRadius,
          borderSide: BorderSide(color: c.focusRing, width: 2),
        ),
        errorBorder: OutlineInputBorder(
          borderRadius: Radii.fieldRadius,
          borderSide: BorderSide(color: c.error),
        ),
        focusedErrorBorder: OutlineInputBorder(
          borderRadius: Radii.fieldRadius,
          borderSide: BorderSide(color: c.error, width: 2),
        ),
      ),
      chipTheme: ChipThemeData(
        backgroundColor: c.surfaceMuted,
        selectedColor: c.primarySurface,
        side: BorderSide(color: c.border),
        labelStyle: text.labelMedium ?? const TextStyle(),
        shape: const StadiumBorder(),
        padding: const EdgeInsets.symmetric(
          horizontal: Space.md,
          vertical: Space.sm,
        ),
      ),
      bottomNavigationBarTheme: BottomNavigationBarThemeData(
        backgroundColor: c.surface,
        selectedItemColor: c.primary,
        unselectedItemColor: c.textTertiary,
        selectedLabelStyle: text.labelSmall?.copyWith(color: c.primary),
        unselectedLabelStyle: text.labelSmall,
        type: BottomNavigationBarType.fixed,
        elevation: 0,
      ),
      bottomSheetTheme: BottomSheetThemeData(
        backgroundColor: c.surface,
        surfaceTintColor: Colors.transparent,
        shape: const RoundedRectangleBorder(borderRadius: Radii.sheetRadius),
        showDragHandle: true,
        dragHandleColor: c.border,
      ),
      dialogTheme: DialogThemeData(
        backgroundColor: c.surface,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(Radii.xl),
        ),
        titleTextStyle: text.titleLarge,
        contentTextStyle: text.bodyMedium,
      ),
      snackBarTheme: SnackBarThemeData(
        behavior: SnackBarBehavior.floating,
        backgroundColor: c.textPrimary,
        contentTextStyle: text.bodyMedium?.copyWith(color: c.background),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(Radii.md),
        ),
      ),
      listTileTheme: ListTileThemeData(
        iconColor: c.textSecondary,
        titleTextStyle: text.titleSmall,
        subtitleTextStyle: text.bodySmall,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(Radii.md),
        ),
      ),
      progressIndicatorTheme: ProgressIndicatorThemeData(
        color: c.primary,
        linearTrackColor: c.skeleton,
        circularTrackColor: c.skeleton,
      ),
      switchTheme: SwitchThemeData(
        thumbColor: WidgetStateProperty.resolveWith(
          (Set<WidgetState> states) =>
              states.contains(WidgetState.selected) ? c.onPrimary : c.surface,
        ),
        trackColor: WidgetStateProperty.resolveWith(
          (Set<WidgetState> states) => states.contains(WidgetState.selected)
              ? c.primary
              : c.surfaceMuted,
        ),
        trackOutlineColor: WidgetStatePropertyAll<Color>(c.borderStrong),
      ),
      radioTheme: RadioThemeData(
        fillColor: WidgetStateProperty.resolveWith(
          (Set<WidgetState> states) => states.contains(WidgetState.selected)
              ? c.primary
              : c.borderStrong,
        ),
      ),
      checkboxTheme: CheckboxThemeData(
        fillColor: WidgetStateProperty.resolveWith(
          (Set<WidgetState> states) => states.contains(WidgetState.selected)
              ? c.primary
              : Colors.transparent,
        ),
        checkColor: WidgetStatePropertyAll<Color>(c.onPrimary),
        side: BorderSide(color: c.borderStrong, width: 1.5),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(Radii.sm / 2),
        ),
      ),
      tabBarTheme: TabBarThemeData(
        labelColor: c.primary,
        unselectedLabelColor: c.textSecondary,
        labelStyle: text.labelLarge,
        unselectedLabelStyle: text.labelMedium,
        indicatorColor: c.primary,
        indicatorSize: TabBarIndicatorSize.label,
        dividerColor: c.divider,
      ),
    );
  }
}
