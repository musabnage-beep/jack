import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:jack_customer/models/catalog.dart';
import 'package:jack_customer/models/common.dart';
import 'package:jack_customer/models/enums.dart';
import 'package:jack_customer/theme/app_theme.dart';
import 'package:jack_customer/ui/category_art.dart';

/// The catalogue seeds `iconName` for every category and `imageUrl` for none of
/// them, so the drawn fallback is the normal case rather than the edge, and
/// these assert the path the customer actually sees.
void main() {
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
      for (final String slug in seeded) {
        expect(
          CategoryArt.resolve(slug: slug).icon,
          isNot(CategoryArt.fallback.icon),
          reason: slug,
        );
      }
    });

    test('every seeded slug has a picture of its own', () {
      final Set<String> emoji = <String>{
        for (final String slug in seeded) CategoryArt.resolve(slug: slug).emoji,
      };
      // Distinct, not merely present: the strip is wayfinding, and two aisles
      // wearing the same picture is the one way it can be worse than labels
      // alone.
      expect(emoji, hasLength(seeded.length));
      expect(emoji, isNot(contains(CategoryArt.fallback.emoji)));
    });
  });

  group('artFor', () {
    Product product({String categoryId = 'cat_1'}) => Product(
      id: 'p_1',
      sku: 'SKU-1',
      slug: 'p-1',
      name: const LocalizedText(ar: 'تفاح', en: 'Apple'),
      categoryId: categoryId,
      images: const <String>[],
      unit: ProductUnit.kg,
      stepQuantity: 1,
      price: 1150,
      compareAtPrice: null,
      isPurchasable: true,
      inStock: true,
    );

    test('a product takes the picture of the aisle it sits in', () {
      final Map<String, Category> byId = <String, Category>{
        'cat_1': category(slug: 'bakery', iconName: 'bread'),
      };
      expect(
        artFor(byId, product())?.emoji,
        CategoryArt.resolve(slug: 'bakery').emoji,
      );
    });

    test('an aisle the app has not loaded yields nothing', () {
      // Null, not the fallback: the card then draws the neutral bag itself.
      // Guessing a picture here would put a loaf on a bottle of bleach.
      expect(artFor(const <String, Category>{}, product()), isNull);
    });
  });

  group('CategoryThumb', () {
    testWidgets('a category with no photo draws its picture', (
      WidgetTester tester,
    ) async {
      await pump(tester, CategoryThumb(category: category(), size: 64));

      expect(find.byType(Image), findsNothing);
      expect(find.text('🥕'), findsOneWidget);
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
