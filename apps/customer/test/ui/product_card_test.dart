import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:jack_customer/models/catalog.dart';
import 'package:jack_customer/models/common.dart';
import 'package:jack_customer/models/enums.dart';
import 'package:jack_customer/theme/app_theme.dart';
import 'package:jack_customer/ui/product_card.dart';
import 'package:jack_customer/ui/product_image.dart';

/// The card's add control. Asserted on which buttons exist and what they call,
/// never on where they sit: the font `flutter test` ships gives every glyph a
/// full em, so any geometry measured here is the test font's and not the
/// phone's.
void main() {
  Product product({bool isPurchasable = true}) => Product(
    id: 'p_1',
    sku: 'SKU-1',
    slug: 'p-1',
    name: const LocalizedText(ar: 'تفاح', en: 'Apple'),
    categoryId: 'cat_1',
    images: const <String>[],
    unit: ProductUnit.kg,
    stepQuantity: 1,
    price: 1150,
    compareAtPrice: null,
    isPurchasable: isPurchasable,
    inStock: isPurchasable,
  );

  Future<void> pump(
    WidgetTester tester, {
    int quantityInCart = 0,
    bool busy = false,
    bool isPurchasable = true,
    TextDirection textDirection = TextDirection.ltr,
    VoidCallback? onTap,
    VoidCallback? onAdd,
    VoidCallback? onRemove,
  }) => tester.pumpWidget(
    MaterialApp(
      theme: AppTheme.light(),
      home: Directionality(
        textDirection: textDirection,
        child: Scaffold(
          body: Center(
            child: SizedBox(
              width: 180,
              height: 180 + kProductCardTextExtent,
              child: ProductCard(
                product: product(isPurchasable: isPurchasable),
                locale: AppLocale.ar,
                quantityInCart: quantityInCart,
                busy: busy,
                onTap: onTap ?? () {},
                onAdd: onAdd ?? () {},
                onRemove: onRemove,
              ),
            ),
          ),
        ),
      ),
    ),
  );

  testWidgets('an empty basket gets a plain add button', (
    WidgetTester tester,
  ) async {
    await pump(tester, onRemove: () {});

    expect(find.byIcon(Icons.add_rounded), findsOneWidget);
    expect(find.byIcon(Icons.remove_rounded), findsNothing);
    expect(find.byIcon(Icons.delete_outline_rounded), findsNothing);
  });

  testWidgets('one in the basket turns the button into a stepper', (
    WidgetTester tester,
  ) async {
    await pump(tester, quantityInCart: 1, onRemove: () {});

    expect(find.byIcon(Icons.add_rounded), findsOneWidget);
    expect(find.text('1'), findsOneWidget);
    // The last one out is a removal, so it says so rather than drawing a minus
    // that silently deletes the line.
    expect(find.byIcon(Icons.delete_outline_rounded), findsOneWidget);
    expect(find.byIcon(Icons.remove_rounded), findsNothing);
  });

  testWidgets('above one, the down side is a minus', (
    WidgetTester tester,
  ) async {
    await pump(tester, quantityInCart: 3, onRemove: () {});

    expect(find.text('3'), findsOneWidget);
    expect(find.byIcon(Icons.remove_rounded), findsOneWidget);
    expect(find.byIcon(Icons.delete_outline_rounded), findsNothing);
  });

  testWidgets('each side calls its own callback', (WidgetTester tester) async {
    int added = 0;
    int removed = 0;
    await pump(
      tester,
      quantityInCart: 2,
      onAdd: () => added++,
      onRemove: () => removed++,
    );

    await tester.tap(find.byIcon(Icons.add_rounded));
    await tester.pump(Duration.zero);
    expect(<int>[added, removed], <int>[1, 0]);

    await tester.tap(find.byIcon(Icons.remove_rounded));
    await tester.pump(Duration.zero);
    expect(<int>[added, removed], <int>[1, 1]);
  });

  testWidgets('a caller that cannot decrement keeps the count-only button', (
    WidgetTester tester,
  ) async {
    // No `onRemove`: a shelf that only ever adds should not draw a stepper
    // whose other half does nothing.
    await pump(tester, quantityInCart: 2);

    expect(find.byIcon(Icons.add_rounded), findsOneWidget);
    expect(find.byIcon(Icons.remove_rounded), findsNothing);
    expect(find.byIcon(Icons.delete_outline_rounded), findsNothing);
  });

  testWidgets('an out-of-stock product cannot be added to', (
    WidgetTester tester,
  ) async {
    int added = 0;
    await pump(tester, isPurchasable: false, onAdd: () => added++);

    expect(find.text('غير متوفر'), findsOneWidget);
    await tester.tap(find.byIcon(Icons.add_rounded));
    await tester.pump(Duration.zero);
    expect(added, 0);
  });

  testWidgets('a pending mutation replaces the control with its spinner', (
    WidgetTester tester,
  ) async {
    await pump(tester, quantityInCart: 2, busy: true, onRemove: () {});

    expect(find.byType(CircularProgressIndicator), findsOneWidget);
    // Including the minus: a second tap while the first is in flight is how a
    // quantity ends up two steps from where the customer meant it.
    expect(find.byIcon(Icons.remove_rounded), findsNothing);
    expect(find.byIcon(Icons.add_rounded), findsNothing);
  });

  testWidgets('a tap on the spinner does not open the product', (
    WidgetTester tester,
  ) async {
    int opened = 0;
    await pump(
      tester,
      quantityInCart: 1,
      busy: true,
      onTap: () => opened++,
      onRemove: () {},
    );

    await tester.tap(find.byType(CircularProgressIndicator));
    await tester.pump(Duration.zero);
    // The chip has no button in it while the request is in flight, so without
    // something absorbing the tap it reaches the card and navigates away -
    // which is what tapping "+" twice in a row actually did.
    expect(opened, 0);
  });

  testWidgets('right-to-left, the plus keeps the plain button\'s corner', (
    WidgetTester tester,
  ) async {
    await pump(
      tester,
      quantityInCart: 2,
      textDirection: TextDirection.rtl,
      onRemove: () {},
    );

    // Two fixed-size icon boxes compared against each other, not text, so the
    // test font's full-em glyphs cannot move the answer. The control is pinned
    // by its `start` edge, which in RTL is the right one: put the minus first
    // and it takes the spot the thumb just tapped.
    final double plus = tester.getCenter(find.byIcon(Icons.add_rounded)).dx;
    final double minus = tester.getCenter(find.byIcon(Icons.remove_rounded)).dx;
    expect(plus, greaterThan(minus));
  });

  testWidgets('the grid placeholder lays out the same tiles', (
    WidgetTester tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light(),
        home: const Scaffold(body: ProductGridSkeleton(itemCount: 4)),
      ),
    );

    expect(tester.takeException(), isNull);
    // Four tiles of four greys each - image, two name lines, price.
    expect(find.byType(Skeleton), findsNWidgets(16));
  });
}
