import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:jack_customer/models/catalog.dart';
import 'package:jack_customer/models/common.dart';
import 'package:jack_customer/theme/app_theme.dart';
import 'package:jack_customer/ui/category_art.dart';

/// The catalogue seeds `iconName` for every category and `imageUrl` for none of
/// them, so the drawn fallback is the normal case rather than the edge, and
/// these assert the path the customer actually sees.
void main() {
  Category category({
    String slug = 'fresh-produce',
    String? iconName = 'carrot',
    String? imageUrl,
  }) => Category(
    id: 'cat_1',
    slug: slug,
    name: const LocalizedText(ar: 'خضار وفواكه', en: 'Fresh Produce'),
    imageUrl: imageUrl,
    iconName: iconName,
    parentId: null,
    sortOrder: 0,
    isActive: true,
    children: const <Category>[],
  );

  Future<void> pump(WidgetTester tester, Widget child) => tester.pumpWidget(
    MaterialApp(
      theme: AppTheme.light(),
      home: Scaffold(body: Center(child: child)),
    ),
  );

  group('CategoryArt.resolve', () {
    test('an icon name wins', () {
      expect(
        CategoryArt.resolve(iconName: 'bread').icon,
        Icons.bakery_dining_rounded,
      );
    });

    test('the slug is the second chance when the icon name is unknown', () {
      expect(
        CategoryArt.resolve(iconName: 'croissant', slug: 'bakery').icon,
        Icons.bakery_dining_rounded,
      );
    });

    test(
      'an unknown category falls back to the basket rather than to grey',
      () {
        expect(
          CategoryArt.resolve(iconName: 'flux', slug: 'flux').icon,
          CategoryArt.fallback.icon,
        );
      },
    );

    test('every seeded slug resolves to something other than the fallback', () {
      const List<String> seeded = <String>[
        'fresh-produce',
        'dairy-eggs',
        'bakery',
        'meat-poultry',
        'beverages',
        'pantry',
        'snacks',
        'household',
      ];
      for (final String slug in seeded) {
        expect(
          CategoryArt.resolve(slug: slug).icon,
          isNot(CategoryArt.fallback.icon),
          reason: slug,
        );
      }
    });
  });

  group('CategoryThumb', () {
    testWidgets('a category with no photo draws its glyph', (
      WidgetTester tester,
    ) async {
      await pump(tester, CategoryThumb(category: category(), size: 64));

      expect(find.byType(Image), findsNothing);
      expect(find.byIcon(Icons.eco_rounded), findsOneWidget);
    });

    testWidgets('a category with a photo still loads it', (
      WidgetTester tester,
    ) async {
      await pump(
        tester,
        CategoryThumb(
          category: category(imageUrl: 'https://example.test/produce.jpg'),
          size: 64,
        ),
      );

      expect(find.byType(Image), findsOneWidget);
    });
  });
}
