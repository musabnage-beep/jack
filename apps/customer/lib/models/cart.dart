import 'common.dart';
import 'enums.dart';
import 'json.dart';

/// One line of the cart, priced by the server on every read.
///
/// [unitPrice] is not a remembered price. The cart stores a product id and a
/// quantity and nothing else, so there is no code path by which a price the
/// client once saw could become the price that is charged. What arrives here is
/// what the branch shelf says right now, which is why a line can change price
/// or sprout an [issue] between one screen and the next.
class CartLine {
  const CartLine({
    required this.id,
    required this.productId,
    required this.name,
    required this.sku,
    required this.imageUrl,
    required this.unit,
    required this.stepQuantity,
    required this.quantity,
    required this.unitPrice,
    required this.lineTotal,
    required this.availableQuantity,
    required this.issue,
  });

  factory CartLine.fromJson(Map<String, Object?> json) => CartLine(
    id: json.str('id'),
    productId: json.str('productId'),
    name: LocalizedText.fromJson(json.obj('name')),
    sku: json.str('sku'),
    imageUrl: json.strOrNull('imageUrl'),
    unit: ProductUnit.parse(json.str('unit')),
    stepQuantity: json.decimalOr('stepQuantity', 1),
    quantity: json.integer('quantity'),
    unitPrice: json.integer('unitPrice'),
    lineTotal: json.integer('lineTotal'),
    availableQuantity: json.integerOr('availableQuantity', 0),
    issue: CartLineIssue.parse(json.strOrNull('issue')),
  );

  final String id;
  final String productId;
  final LocalizedText name;
  final String sku;
  final String? imageUrl;
  final ProductUnit unit;
  final double stepQuantity;
  final int quantity;

  /// Halalas.
  final int unitPrice;

  /// Halalas.
  final int lineTotal;

  final int availableQuantity;

  /// Null when the line is fine as it stands.
  final CartLineIssue? issue;

  bool get isBuyable => issue == null;
}

/// The cart for one branch.
///
/// A cart belongs to a branch, not to the customer alone: the same product has
/// a different price and a different shelf in a different store, so switching
/// branch means asking for a different cart, not re-pricing this one.
class Cart {
  const Cart({
    required this.id,
    required this.branchId,
    required this.items,
    required this.itemCount,
    required this.unitCount,
    required this.subtotal,
    required this.hasIssues,
  });

  factory Cart.fromJson(Map<String, Object?> json) => Cart(
    // Null until the customer adds a first item and the cart row is created.
    // Distinct from an emptied cart, which has a row and an id.
    id: json.strOrNull('id'),
    branchId: json.str('branchId'),
    items: json.list<CartLine>('items', CartLine.fromJson),
    itemCount: json.integerOr('itemCount', 0),
    unitCount: json.integerOr('unitCount', 0),
    subtotal: json.integerOr('subtotal', 0),
    hasIssues: json.boolean('hasIssues'),
  );

  /// The state before anything has ever been added, used as the initial value
  /// so no screen has to special-case "not loaded yet" separately from "empty".
  const Cart.empty(this.branchId)
    : id = null,
      items = const <CartLine>[],
      itemCount = 0,
      unitCount = 0,
      subtotal = 0,
      hasIssues = false;

  final String? id;
  final String branchId;
  final List<CartLine> items;

  /// Distinct lines - what the badge shows.
  final int itemCount;

  /// Total units across every line.
  final int unitCount;

  /// Halalas. Sums only the lines that could actually be bought, so the figure
  /// on screen is always one the customer could pay.
  final int subtotal;

  final bool hasIssues;

  bool get isEmpty => items.isEmpty;

  int quantityOf(String productId) {
    for (final CartLine line in items) {
      if (line.productId == productId) return line.quantity;
    }
    return 0;
  }

  bool contains(String productId) => quantityOf(productId) > 0;
}
