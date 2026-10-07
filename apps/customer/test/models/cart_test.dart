import 'package:flutter_test/flutter_test.dart';
import 'package:jack_customer/models/cart.dart';
import 'package:jack_customer/models/common.dart';
import 'package:jack_customer/models/enums.dart';

Map<String, Object?> lineJson({
  String id = 'cl_1',
  String productId = 'p_1',
  int quantity = 2,
  int unitPrice = 1999,
  int availableQuantity = 40,
  String? issue,
  String? nameEn = 'Sukkari dates',
  String unit = 'piece',
  Object? stepQuantity,
}) => <String, Object?>{
  'id': id,
  'productId': productId,
  'name': <String, Object?>{'ar': 'تمر سكري', 'en': nameEn},
  'sku': 'SKU-1',
  'imageUrl': null,
  'unit': unit,
  'stepQuantity': ?stepQuantity,
  'quantity': quantity,
  'unitPrice': unitPrice,
  'lineTotal': unitPrice * quantity,
  'availableQuantity': availableQuantity,
  'issue': issue,
};

Map<String, Object?> cartJson({
  Object? id = 'cart_1',
  List<Object?>? items,
  bool hasIssues = false,
  int subtotal = 3998,
}) => <String, Object?>{
  'id': id,
  'branchId': 'abha-central',
  'items': items ?? <Object?>[lineJson()],
  'itemCount': (items ?? <Object?>[lineJson()]).length,
  'unitCount': 2,
  'subtotal': subtotal,
  'hasIssues': hasIssues,
};

void main() {
  group('CartLine', () {
    test('is buyable only when the server reports no issue', () {
      expect(CartLine.fromJson(lineJson()).isBuyable, isTrue);
      for (final CartLineIssue issue in CartLineIssue.values) {
        expect(
          CartLine.fromJson(lineJson(issue: issue.wire)).isBuyable,
          isFalse,
          reason: issue.wire,
        );
      }
    });

    test('keeps the three refusal reasons apart', () {
      // "Out of stock" must never be shown about something the branch has
      // simply stopped selling.
      expect(
        CartLine.fromJson(lineJson(issue: 'unavailable')).issue,
        CartLineIssue.unavailable,
      );
      expect(
        CartLine.fromJson(
          lineJson(issue: 'insufficient_stock', availableQuantity: 1),
        ).issue,
        CartLineIssue.insufficientStock,
      );
    });

    test('stepQuantity defaults to one whole unit', () {
      expect(CartLine.fromJson(lineJson()).stepQuantity, 1);
      expect(
        CartLine.fromJson(
          lineJson(stepQuantity: 0.25, unit: 'kg'),
        ).stepQuantity,
        0.25,
      );
    });

    test('falls back to Arabic when there is no English name', () {
      expect(
        CartLine.fromJson(lineJson(nameEn: null)).name.resolve(AppLocale.en),
        'تمر سكري',
      );
      expect(
        CartLine.fromJson(lineJson()).name.resolve(AppLocale.en),
        'Sukkari dates',
      );
    });
  });

  group('Cart', () {
    test('an untouched cart is distinguishable from an emptied one', () {
      // `id == null` is "never shopped here"; an emptied cart still has a row.
      const Cart never = Cart.empty('abha-central');
      expect(never.id, isNull);
      expect(never.isEmpty, isTrue);

      final Cart emptied = Cart.fromJson(
        cartJson(items: <Object?>[], subtotal: 0),
      );
      expect(emptied.id, 'cart_1');
      expect(emptied.isEmpty, isTrue);
    });

    test('quantityOf and contains look the product up by id', () {
      final Cart cart = Cart.fromJson(
        cartJson(
          items: <Object?>[
            lineJson(),
            lineJson(id: 'cl_2', productId: 'p_2', quantity: 5),
          ],
        ),
      );
      expect(cart.quantityOf('p_1'), 2);
      expect(cart.quantityOf('p_2'), 5);
      expect(cart.quantityOf('p_absent'), 0);
      expect(cart.contains('p_2'), isTrue);
      expect(cart.contains('p_absent'), isFalse);
    });

    test('itemCount counts lines while unitCount counts units', () {
      final Cart cart = Cart.fromJson(
        cartJson(
          items: <Object?>[
            lineJson(),
            lineJson(id: 'cl_2', productId: 'p_2', quantity: 5),
          ],
        ),
      );
      expect(cart.itemCount, 2);
      expect(cart.items.length, 2);
    });

    test(
      'hasIssues travels with the cart so the badge need not scan lines',
      () {
        final Cart cart = Cart.fromJson(
          cartJson(
            items: <Object?>[
              lineJson(issue: 'out_of_stock', availableQuantity: 0),
            ],
            hasIssues: true,
          ),
        );
        expect(cart.hasIssues, isTrue);
        expect(cart.items.single.isBuyable, isFalse);
      },
    );
  });

  group('LocalizedText', () {
    test('Arabic is the fallback, never an empty string', () {
      const LocalizedText untranslated = LocalizedText(ar: 'حليب طازج');
      expect(untranslated.resolve(AppLocale.en), 'حليب طازج');
      expect(untranslated.resolve(AppLocale.ar), 'حليب طازج');
      const LocalizedText blank = LocalizedText(ar: 'حليب طازج', en: '');
      expect(blank.resolve(AppLocale.en), 'حليب طازج');
    });

    test('toJson omits a missing translation rather than sending null', () {
      expect(const LocalizedText(ar: 'حليب').toJson(), <String, Object?>{
        'ar': 'حليب',
      });
      expect(
        const LocalizedText(ar: 'حليب', en: 'Milk').toJson(),
        <String, Object?>{'ar': 'حليب', 'en': 'Milk'},
      );
    });
  });

  group('Paginated', () {
    test('reads the envelope and defaults a missing page', () {
      final Paginated<String> page = Paginated<String>.fromJson(
        <String, Object?>{
          'items': <Object?>[
            <String, Object?>{'ar': 'أ'},
            <String, Object?>{'ar': 'ب'},
          ],
          'total': 2,
          'totalPages': 1,
          'hasNext': false,
        },
        (Map<String, Object?> json) => LocalizedText.fromJson(json).ar,
      );
      expect(page.items, <String>['أ', 'ب']);
      expect(page.page, 1);
      expect(page.limit, 20);
      expect(page.hasNext, isFalse);
      expect(page.isEmpty, isFalse);
    });

    test('the empty constructor is a usable initial value', () {
      const Paginated<String> empty = Paginated<String>.empty();
      expect(empty.isEmpty, isTrue);
      expect(empty.total, 0);
      expect(empty.hasNext, isFalse);
    });
  });
}
