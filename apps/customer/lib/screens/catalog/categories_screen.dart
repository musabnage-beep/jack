import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../../models/branch.dart';
import '../../models/catalog.dart';
import '../../models/enums.dart';
import '../../state/branch_controller.dart';
import '../../state/catalog_controller.dart';
import '../../state/session_controller.dart';
import '../../theme/tokens.dart';
import '../../ui/async_view.dart';
import '../../ui/brand_chrome.dart';
import '../../ui/category_art.dart';
import '../../ui/state_views.dart';

/// The full aisle map: every shelf in the shop, as one grid of tiles.
///
/// Flat, the way the reference pack draws it, which means the tree is flattened
/// into it - a parent followed by its own children, in order. That has a real
/// cost: "ألبان" and "حليب" end up side by side as peers, and the grid no longer
/// says which contains which. It is still the better screen. The rows-with-chips
/// version this replaced spent a full tile-height of vertical space per aisle on
/// saying so, and a customer looking for milk is looking for milk rather than
/// for the shape of the catalogue.
class CategoriesScreen extends StatefulWidget {
  const CategoriesScreen({super.key});

  @override
  State<CategoriesScreen> createState() => _CategoriesScreenState();
}

class _CategoriesScreenState extends State<CategoriesScreen> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      unawaited(context.read<CatalogController>().load());
    });
  }

  void _open(Category category, AppLocale locale) {
    context.push(
      Uri(
        path: '/products',
        queryParameters: <String, String>{
          'categoryId': category.id,
          'title': category.name.resolve(locale),
        },
      ).toString(),
    );
  }

  /// The tree, depth-first, as one list.
  ///
  /// Only the names change order here - nothing is dropped and nothing is
  /// re-parented - so a child always follows the aisle it belongs to, which is
  /// the only hierarchy the flat grid can still carry.
  List<Category> _flatten(List<Category> roots) => <Category>[
    for (final Category root in roots) ...<Category>[root, ...root.children],
  ];

  @override
  Widget build(BuildContext context) {
    final CatalogController catalog = context.watch<CatalogController>();
    final Branch? branch = context.watch<BranchController>().selected;
    final AppLocale locale = context.select<SessionController, AppLocale>(
      (SessionController session) => session.locale,
    );

    return Scaffold(
      appBar: JackLocationBar(
        label: branch?.name.ar ?? 'اختر الفرع',
        onTap: () => context.push('/branches'),
        actions: <Widget>[
          IconButton(
            icon: const Icon(Icons.search_rounded),
            tooltip: 'ابحث عن منتجات',
            onPressed: () => context.push('/search'),
          ),
          const SizedBox(width: Space.sm),
        ],
      ),
      body: SafeArea(
        child: AsyncView<List<Category>>(
          value: catalog.categories,
          onRetry: () => catalog.load(force: true),
          isEmpty: (List<Category> list) => list.isEmpty,
          empty: const AppEmptyView(
            title: 'لا توجد تصنيفات',
            icon: Icons.category_outlined,
          ),
          builder: (BuildContext context, List<Category> roots) {
            final List<Category> list = _flatten(roots);
            return RefreshIndicator(
              onRefresh: () => catalog.load(force: true),
              child: GridView.builder(
                padding: const EdgeInsets.fromLTRB(
                  kScreenPadding,
                  kScreenPadding,
                  kScreenPadding,
                  Space.xl3,
                ),
                gridDelegate: const _CategoryGridDelegate(),
                itemCount: list.length,
                itemBuilder: (BuildContext context, int index) {
                  final Category category = list[index];
                  return CategoryTile(
                    category: category,
                    label: category.name.resolve(locale),
                    // The aisle map prints the name *on* the card - that is
                    // how the reference draws this screen, and it is the one
                    // thing that distinguishes it from the home strip, where
                    // the names sit on the page tint underneath.
                    labelInside: true,
                    tileSize: _CategoryGridDelegate.tileFor(
                      MediaQuery.sizeOf(context).width - kScreenPadding * 2,
                    ),
                    onTap: () => _open(category, locale),
                  );
                },
              ),
            );
          },
        ),
      ),
    );
  }
}

/// Square art plus one line of label - width plus a constant, not a ratio.
///
/// The same problem the product grid has, and the same answer: a
/// `childAspectRatio` is correct at exactly one screen width, and every phone
/// that is not that width gets either a clipped label or a gap under it.
class _CategoryGridDelegate extends SliverGridDelegate {
  const _CategoryGridDelegate();

  /// Sized so the aisle map comes out **four** tiles wide, which is how the
  /// reference pack draws it. This is a ceiling, not the tile size: the grid
  /// divides the row by however many of these fit, so the number that matters is
  /// the column count it produces. At 110 a 360dp handset got
  /// `(360-32)/(110+12) = 2.7 -> 3` columns and a wide, lonely grid; at 84 it
  /// gets `3.4 -> 4`, and a 411dp phone `3.9 -> 4`.
  static const double _maxCrossAxisExtent = 84;

  /// One line of `labelSmall` at the Arabic face's line box, plus the padding
  /// that holds it off the card's bottom edge. One line rather than two because
  /// the name is now printed on the card, and a card that grows a second line
  /// for one aisle out of twelve makes a ragged grid.
  ///
  /// It also sets the card's proportion, which the reference does fix: the
  /// aisle tiles there are 0.73 as wide as they are tall. On a 411dp phone the
  /// column resolves to ~86, so 86 + 32 = 118 and 86/118 = 0.73.
  static const double labelExtent = 32;

  static int columnsFor(double width) =>
      (width / (_maxCrossAxisExtent + Space.md)).ceil();

  static double tileFor(double width) {
    final int columns = columnsFor(width);
    return (width - Space.md * (columns - 1)) / columns;
  }

  @override
  SliverGridLayout getLayout(SliverConstraints constraints) {
    final int columns = columnsFor(constraints.crossAxisExtent);
    final double tile = tileFor(constraints.crossAxisExtent);

    return SliverGridRegularTileLayout(
      crossAxisCount: columns,
      mainAxisStride: tile + labelExtent + Space.lg,
      crossAxisStride: tile + Space.md,
      childMainAxisExtent: tile + labelExtent,
      childCrossAxisExtent: tile,
      reverseCrossAxis: axisDirectionIsReversed(constraints.crossAxisDirection),
    );
  }

  @override
  bool shouldRelayout(_CategoryGridDelegate oldDelegate) => false;
}
