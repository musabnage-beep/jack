import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../data/catalog_repository.dart';
import '../../state/branch_controller.dart';
import '../../state/catalog_controller.dart';
import '../../theme/colors.dart';
import '../../theme/tokens.dart';
import '../../ui/state_views.dart';
import 'product_grid.dart';

/// One listing: a category's products, a search result, or both.
///
/// The same screen serves every entry point because they differ only in the
/// query they start with. A separate "search results" screen would duplicate the
/// grid, the pagination and the add-to-cart wiring so that it could show the same
/// thing with a different title.
class ProductListScreen extends StatefulWidget {
  const ProductListScreen({
    super.key,
    this.categoryId,
    this.title,
    this.autofocusSearch = false,
  });

  final String? categoryId;
  final String? title;

  /// True when arriving from the search icon, so the keyboard is already up.
  final bool autofocusSearch;

  @override
  State<ProductListScreen> createState() => _ProductListScreenState();
}

class _ProductListScreenState extends State<ProductListScreen> {
  /// Long enough that a fast typist sends one request instead of nine, short
  /// enough that a pause between words already shows results.
  static const Duration _debounce = Duration(milliseconds: 350);

  late final ProductListController _controller;
  final TextEditingController _search = TextEditingController();
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _controller = ProductListController(
      repository: context.read<CatalogRepository>(),
      branchId: context.read<BranchController>().branchId ?? '',
      query: ProductQuery(categoryId: widget.categoryId),
    );
  }

  @override
  void dispose() {
    _timer?.cancel();
    _search.dispose();
    _controller.dispose();
    super.dispose();
  }

  void _onSearchChanged(String value) {
    _timer?.cancel();
    _timer = Timer(_debounce, () {
      final String trimmed = value.trim();
      _controller.setQuery(
        _controller.query.copyWith(
          search: trimmed.isEmpty ? null : trimmed,
          clearSearch: trimmed.isEmpty,
        ),
      );
    });
  }

  void _toggleInStockOnly() {
    _controller.setQuery(
      _controller.query.copyWith(inStockOnly: !_controller.query.inStockOnly),
    );
  }

  void _setSort(String sortBy) {
    _controller.setQuery(_controller.query.copyWith(sortBy: sortBy));
  }

  @override
  Widget build(BuildContext context) {
    final BranchController branches = context.watch<BranchController>();
    final String? branchId = branches.branchId;

    if (branchId == null) {
      return Scaffold(
        appBar: AppBar(title: Text(widget.title ?? 'المنتجات')),
        body: const AppEmptyView(
          title: 'اختر فرعاً أولاً',
          description: 'الأسعار والتوفر تختلف من فرع إلى آخر',
          icon: Icons.storefront_outlined,
        ),
      );
    }
    _controller.branchId = branchId;

    return ChangeNotifierProvider<ProductListController>.value(
      value: _controller,
      child: Scaffold(
        appBar: AppBar(title: Text(widget.title ?? 'المنتجات')),
        body: SafeArea(
          child: Column(
            children: <Widget>[
              Padding(
                padding: const EdgeInsets.fromLTRB(
                  kScreenPadding,
                  Space.sm,
                  kScreenPadding,
                  Space.sm,
                ),
                child: TextField(
                  controller: _search,
                  autofocus: widget.autofocusSearch,
                  textInputAction: TextInputAction.search,
                  onChanged: _onSearchChanged,
                  decoration: InputDecoration(
                    hintText: 'ابحث عن منتج',
                    prefixIcon: const Icon(Icons.search_rounded),
                    suffixIcon: ValueListenableBuilder<TextEditingValue>(
                      valueListenable: _search,
                      builder:
                          (
                            BuildContext context,
                            TextEditingValue value,
                            Widget? child,
                          ) => value.text.isEmpty
                          ? const SizedBox.shrink()
                          : IconButton(
                              icon: const Icon(Icons.close_rounded),
                              tooltip: 'مسح البحث',
                              onPressed: () {
                                _search.clear();
                                _onSearchChanged('');
                              },
                            ),
                    ),
                  ),
                ),
              ),
              _Filters(
                controller: _controller,
                onToggleStock: _toggleInStockOnly,
                onSort: _setSort,
              ),
              Expanded(
                child: ListenableBuilder(
                  listenable: _controller,
                  builder: (BuildContext context, Widget? child) => ProductGrid(
                    controller: _controller,
                    empty: _emptyFor(_controller.query),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _emptyFor(ProductQuery query) {
    final String? term = query.search;
    if (term != null) {
      return AppEmptyView(
        title: 'لا نتائج لـ "$term"',
        description: 'تأكد من الإملاء أو جرّب كلمة أعم',
        icon: Icons.search_off_rounded,
      );
    }
    if (query.inStockOnly) {
      return const AppEmptyView(
        title: 'لا يوجد متوفر حالياً في هذا التصنيف',
        description: 'أزل فلتر "المتوفر فقط" لعرض الباقي',
        icon: Icons.inventory_2_outlined,
      );
    }
    return const AppEmptyView(
      title: 'لا توجد منتجات في هذا التصنيف',
      icon: Icons.category_outlined,
    );
  }
}

/// The sort/stock strip.
///
/// Sorting is a menu rather than a row of chips because there are four options
/// and only one can be active; four chips would spend a third of the width
/// telling the customer about three orderings they did not choose.
class _Filters extends StatelessWidget {
  const _Filters({
    required this.controller,
    required this.onToggleStock,
    required this.onSort,
  });

  static const Map<String, String> _sorts = <String, String>{
    'relevance': 'الأنسب',
    'newest': 'الأحدث',
    'priceAsc': 'الأقل سعراً',
    'priceDesc': 'الأعلى سعراً',
  };

  final ProductListController controller;
  final VoidCallback onToggleStock;
  final void Function(String sortBy) onSort;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;

    return ListenableBuilder(
      listenable: controller,
      builder: (BuildContext context, Widget? child) {
        final ProductQuery query = controller.query;
        return SizedBox(
          height: ControlHeight.md,
          child: ListView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: kScreenPadding),
            children: <Widget>[
              FilterChip(
                label: const Text('المتوفر فقط'),
                selected: query.inStockOnly,
                onSelected: (_) => onToggleStock(),
                avatar: query.inStockOnly
                    ? null
                    : const Icon(Icons.inventory_2_outlined, size: 16),
              ),
              const SizedBox(width: Space.sm),
              PopupMenuButton<String>(
                initialValue: query.sortBy,
                onSelected: onSort,
                itemBuilder: (BuildContext context) => <PopupMenuEntry<String>>[
                  for (final MapEntry<String, String> entry in _sorts.entries)
                    PopupMenuItem<String>(
                      value: entry.key,
                      child: Text(entry.value),
                    ),
                ],
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: Space.md),
                  decoration: BoxDecoration(
                    border: Border.all(color: colors.border),
                    borderRadius: BorderRadius.circular(Radii.pill),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: <Widget>[
                      const Icon(Icons.swap_vert_rounded, size: 16),
                      const SizedBox(width: Space.xs),
                      Text(_sorts[query.sortBy] ?? 'الأنسب'),
                    ],
                  ),
                ),
              ),
            ],
          ),
        );
      },
    );
  }
}
