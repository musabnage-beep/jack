import 'common.dart';
import 'enums.dart';
import 'json.dart';

class Category {
  const Category({
    required this.id,
    required this.slug,
    required this.name,
    required this.imageUrl,
    required this.iconName,
    required this.parentId,
    required this.sortOrder,
    required this.isActive,
    required this.children,
  });

  factory Category.fromJson(Map<String, Object?> json) => Category(
    id: json.str('id'),
    slug: json.str('slug'),
    name: LocalizedText.fromJson(json.obj('name')),
    imageUrl: json.strOrNull('imageUrl'),
    iconName: json.strOrNull('iconName'),
    parentId: json.strOrNull('parentId'),
    sortOrder: json.integerOr('sortOrder', 0),
    isActive: json.boolean('isActive', fallback: true),
    children: json.list<Category>('children', Category.fromJson),
  );

  final String id;
  final String slug;
  final LocalizedText name;
  final String? imageUrl;
  final String? iconName;
  final String? parentId;
  final int sortOrder;
  final bool isActive;
  final List<Category> children;

  bool get hasChildren => children.isNotEmpty;

  /// This category and everything beneath it, depth first.
  ///
  /// Browsing "Dairy" should show the milk that is filed under "Dairy > Milk",
  /// not an empty shelf, so a listing gathers the whole subtree's ids.
  List<Category> get subtree => <Category>[
    this,
    for (final Category child in children) ...child.subtree,
  ];
}

/// A product as it appears in a grid.
///
/// [price] is already the effective price for the branch that was asked about -
/// the branch override if one is set, otherwise the catalogue base price. There
/// is nothing to compute here, and nothing that *should* be computed here.
///
/// `stockQuantity` is deliberately absent: the API omits it for customers. How
/// many units are on a shelf is the store's business, and [inStock] plus
/// [isPurchasable] is everything a shopper needs.
class Product {
  const Product({
    required this.id,
    required this.sku,
    required this.slug,
    required this.name,
    required this.categoryId,
    required this.images,
    required this.unit,
    required this.stepQuantity,
    required this.price,
    required this.compareAtPrice,
    required this.isPurchasable,
    required this.inStock,
    this.description,
    this.barcode,
    this.basePrice,
  });

  factory Product.fromJson(Map<String, Object?> json) => Product(
    id: json.str('id'),
    sku: json.str('sku'),
    slug: json.str('slug'),
    name: LocalizedText.fromJson(json.obj('name')),
    categoryId: json.str('categoryId'),
    images: json.strings('images'),
    unit: ProductUnit.parse(json.str('unit')),
    stepQuantity: json.decimalOr('stepQuantity', 1),
    price: json.integer('price'),
    compareAtPrice: json.integerOrNull('compareAtPrice'),
    isPurchasable: json.boolean('isPurchasable'),
    inStock: json.boolean('inStock'),
    // Detail-only fields.
    description: json.objOrNull('description') == null
        ? null
        : LocalizedText.fromJson(json.obj('description')),
    barcode: json.strOrNull('barcode'),
    basePrice: json.integerOrNull('basePrice'),
  );

  final String id;
  final String sku;
  final String slug;
  final LocalizedText name;
  final String categoryId;
  final List<String> images;
  final ProductUnit unit;

  /// The step this product is sold in: 1 for a piece, possibly 0.25 for a kg.
  final double stepQuantity;

  /// Halalas, effective for the branch queried.
  final int price;

  /// Halalas. The "was" price, shown struck through. Null when not on offer.
  final int? compareAtPrice;

  /// True only when active, available, in stock, and stocked by the branch.
  final bool isPurchasable;
  final bool inStock;

  final LocalizedText? description;
  final String? barcode;

  /// Halalas, the catalogue price before any branch override. Detail only.
  final int? basePrice;

  String? get primaryImage => images.isEmpty ? null : images.first;

  /// Only a *lower* compare-at price is a discount. A `compareAtPrice` that is
  /// below `price` would render as a negative saving, so it is treated as not
  /// on offer at all rather than shown as an insult.
  bool get isDiscounted {
    final int? was = compareAtPrice;
    return was != null && was > price;
  }

  int get savings => isDiscounted ? compareAtPrice! - price : 0;

  /// Basis points off, for a "-25٪" badge. Zero when not discounted.
  int get discountBasisPoints {
    if (!isDiscounted) return 0;
    return (savings * 10000) ~/ compareAtPrice!;
  }
}
