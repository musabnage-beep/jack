import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:jack_customer/theme/app_theme.dart';
import 'package:jack_customer/ui/product_image.dart';

/// The decode size is invisible on screen - a photo decoded at four times the
/// size it is drawn at looks identical and costs sixteen times the memory. So
/// it is asserted on the provider rather than on the pixels.
void main() {
  /// Pumps [child] at a fixed device pixel ratio, since the decode width is
  /// measured in device pixels and the default ratio is not guaranteed.
  Future<void> pump(
    WidgetTester tester,
    Widget child, {
    double devicePixelRatio = 2.0,
  }) => tester.pumpWidget(
    MaterialApp(
      theme: AppTheme.light(),
      home: MediaQuery(
        data: MediaQueryData(devicePixelRatio: devicePixelRatio),
        child: Scaffold(body: Center(child: child)),
      ),
    ),
  );

  /// The provider the `Image` ended up with. `cacheWidth` is not a field on
  /// `Image`: it wraps the provider in a `ResizeImage`, and a null one leaves
  /// the provider alone, so the wrapper is the evidence.
  ImageProvider providerOf(WidgetTester tester) =>
      tester.widget<Image>(find.byType(Image)).image;

  group('a photo is decoded at the size it is drawn at', () {
    testWidgets('a 170pt tile at 2x decodes to 340 device pixels', (
      WidgetTester tester,
    ) async {
      await pump(
        tester,
        const SizedBox(
          width: 170,
          height: 170,
          child: ProductImage(url: 'https://example.test/a.jpg'),
        ),
      );

      expect(providerOf(tester), isA<ResizeImage>());
      expect((providerOf(tester) as ResizeImage).width, 340);
    });

    testWidgets('the same tile on a 3x screen asks for more', (
      WidgetTester tester,
    ) async {
      await pump(
        tester,
        const SizedBox(
          width: 170,
          height: 170,
          child: ProductImage(url: 'https://example.test/a.jpg'),
        ),
        devicePixelRatio: 3.0,
      );

      expect((providerOf(tester) as ResizeImage).width, 510);
    });

    testWidgets('an explicit size is used in preference to the constraints', (
      WidgetTester tester,
    ) async {
      // The width the caller asked for, not the 600 the parent would allow.
      await pump(
        tester,
        const SizedBox(
          width: 600,
          child: ProductImage(url: 'https://example.test/a.jpg', size: 64),
        ),
      );

      expect((providerOf(tester) as ResizeImage).width, 128);
    });

    testWidgets(
      'the grid case: sized by an AspectRatio rather than by a parameter',
      (WidgetTester tester) async {
        // How `ProductCard` uses it - no `size`, filling a square cell. This is
        // the case that matters, and the one a `size`-only implementation would
        // have missed entirely.
        await pump(
          tester,
          const SizedBox(
            width: 180,
            child: AspectRatio(
              aspectRatio: 1,
              child: Stack(
                fit: StackFit.expand,
                children: <Widget>[
                  ProductImage(url: 'https://example.test/a.jpg'),
                ],
              ),
            ),
          ),
        );

        expect((providerOf(tester) as ResizeImage).width, 360);
      },
    );

    testWidgets('an unbounded width decodes at full size rather than a guess', (
      WidgetTester tester,
    ) async {
      await pump(
        tester,
        Row(
          children: const <Widget>[
            ProductImage(url: 'https://example.test/a.jpg'),
          ],
        ),
      );

      // Not a `ResizeImage`: a width this code cannot know is better decoded
      // too large than decoded to a guess and drawn blurry.
      expect(providerOf(tester), isA<NetworkImage>());
    });
  });

  testWidgets('a product with no photo loads nothing at all', (
    WidgetTester tester,
  ) async {
    await pump(
      tester,
      const SizedBox(width: 170, height: 170, child: ProductImage(url: null)),
    );

    expect(find.byType(Image), findsNothing);
    // A shopping bag, not `image_not_supported`: most of this catalogue has no
    // photograph, so the no-photo tile is what the shelf mostly looks like and
    // it is drawn as a deliberate state rather than as a failure.
    expect(find.byIcon(Icons.shopping_bag_outlined), findsOneWidget);
  });

  testWidgets('a caller that knows the category draws its glyph instead', (
    WidgetTester tester,
  ) async {
    await pump(
      tester,
      const SizedBox(
        width: 170,
        height: 170,
        child: ProductImage(url: null, fallbackIcon: Icons.eco_rounded),
      ),
    );

    expect(find.byIcon(Icons.eco_rounded), findsOneWidget);
    expect(find.byIcon(Icons.shopping_bag_outlined), findsNothing);
  });

  testWidgets('a picture is preferred to a glyph when both are offered', (
    WidgetTester tester,
  ) async {
    await pump(
      tester,
      const SizedBox(
        width: 170,
        height: 170,
        child: ProductImage(
          url: null,
          fallbackIcon: Icons.eco_rounded,
          fallbackEmoji: '🥕',
        ),
      ),
    );

    expect(find.text('🥕'), findsOneWidget);
    expect(find.byIcon(Icons.eco_rounded), findsNothing);
  });

  testWidgets('the picture is not scaled by the OS text-size setting', (
    WidgetTester tester,
  ) async {
    // Everything that holds one of these is a box with a hard dimension, so a
    // customer on 1.3x would otherwise get a carrot too big for its card.
    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light(),
        home: MediaQuery(
          data: const MediaQueryData(textScaler: TextScaler.linear(2)),
          child: const Scaffold(
            body: Center(child: EmojiGlyph('🥕', size: 20)),
          ),
        ),
      ),
    );

    expect(tester.getSize(find.text('🥕')).height, 20);
  });

  testWidgets('an empty url is the same thing as no url', (
    WidgetTester tester,
  ) async {
    await pump(
      tester,
      const SizedBox(width: 170, height: 170, child: ProductImage(url: '')),
    );

    expect(find.byType(Image), findsNothing);
  });
}
