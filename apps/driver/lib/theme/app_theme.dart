import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'colors.dart';
import 'tokens.dart';
import 'typography.dart';

/// The app's two themes.
///
/// Everything here is derived from [JackColors] rather than from
/// `ColorScheme.fromSeed`. A seed generates a tonal palette that is *close* to
/// the brand green and not equal to it, which is precisely the drift the exact
/// hex values in the brand direction exist to prevent.
///
/// App bars stay light here. The filled green bar belongs to screens a driver
/// pushed into - an order, the map, a delivered receipt - where it marks "this
/// is one job" and the back arrow means something. Painting the tab roots with
/// it too would spend the signal on screens nobody navigated to.
abstract final class AppTheme {
  static ThemeData light() => _build(JackColors.light, Brightness.light);
  static ThemeData dark() => _build(JackColors.dark, Brightness.dark);

  static ThemeData _build(JackColors c, Brightness brightness) {
    final TextTheme text = buildTextTheme(c.textPrimary, c.textSecondary);

    return ThemeData(
      useMaterial3: true,
      brightness: brightness,
      // The page is the soft grey, not white, so a white card reads as a card
      // rather than as a rectangle of border.
      scaffoldBackgroundColor: c.backgroundSoft,
      canvasColor: c.background,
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
        shadow: Palette.neutral900,
        scrim: c.overlay,
        inverseSurface: c.textPrimary,
        onInverseSurface: c.background,
        inversePrimary: c.accent,
      ),
      textTheme: text,
      appBarTheme: AppBarTheme(
        backgroundColor: c.background,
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
          // Taller than the customer app's. The primary button here reports a
          // delivery step, and it is pressed one-handed, outdoors, often in
          // gloves.
          minimumSize: const Size.fromHeight(ControlHeight.lg),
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
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: c.surface,
        surfaceTintColor: Colors.transparent,
        indicatorColor: c.primarySurface,
        elevation: 0,
        // Material's own height for a labelled bar, deliberately not trimmed.
        // The labels are always shown, so the indicator and the word under it
        // both have to fit; the 68 this used to carry clipped "المستحقات" by
        // its descenders, which is the one tab a driver reaches for when money
        // is owed to them.
        labelBehavior: NavigationDestinationLabelBehavior.alwaysShow,
        labelTextStyle: WidgetStateProperty.resolveWith(
          (Set<WidgetState> states) => states.contains(WidgetState.selected)
              ? text.labelMedium!.copyWith(
                  color: c.onPrimarySurface,
                  fontWeight: FontWeight.w600,
                )
              : text.labelMedium!.copyWith(color: c.textTertiary),
        ),
        iconTheme: WidgetStateProperty.resolveWith(
          (Set<WidgetState> states) => IconThemeData(
            size: 24,
            color: states.contains(WidgetState.selected)
                ? c.onPrimarySurface
                : c.textTertiary,
          ),
        ),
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
      tabBarTheme: TabBarThemeData(
        labelColor: c.primary,
        unselectedLabelColor: c.textSecondary,
        labelStyle: text.labelLarge,
        unselectedLabelStyle: text.labelMedium,
        indicatorColor: c.primary,
        indicatorSize: TabBarIndicatorSize.label,
        dividerColor: c.divider,
      ),
      // The two-way switch on the orders screen. A filled pill rather than an
      // underline, because the selected half has to be obvious at arm's length
      // on a handlebar mount.
      segmentedButtonTheme: SegmentedButtonThemeData(
        style: ButtonStyle(
          backgroundColor: WidgetStateProperty.resolveWith(
            (Set<WidgetState> states) => states.contains(WidgetState.selected)
                ? c.primary
                : Colors.transparent,
          ),
          foregroundColor: WidgetStateProperty.resolveWith(
            (Set<WidgetState> states) => states.contains(WidgetState.selected)
                ? c.onPrimary
                : c.textSecondary,
          ),
          textStyle: WidgetStatePropertyAll<TextStyle?>(text.labelLarge),
          side: const WidgetStatePropertyAll<BorderSide>(BorderSide.none),
          shape: WidgetStatePropertyAll<OutlinedBorder>(
            RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(Radii.sm),
            ),
          ),
          minimumSize: const WidgetStatePropertyAll<Size>(
            Size.fromHeight(ControlHeight.md),
          ),
        ),
      ),
    );
  }
}
