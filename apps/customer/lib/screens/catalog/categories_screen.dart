import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../../models/catalog.dart';
import '../../models/enums.dart';
import '../../state/catalog_controller.dart';
import '../../state/session_controller.dart';
import '../../theme/colors.dart';
import '../../theme/tokens.dart';
import '../../ui/async_view.dart';
import '../../ui/product_image.dart';
import '../../ui/state_views.dart';

/// The full aisle map.
///
/// Top-level categories are rows; their children are chips inside the row rather
/// than a second screen. A two-level drill-down would put "Dairy" and then "Milk"
/// behind two taps to reach a shelf that a supermarket puts one aisle sign over.
///
/// The reference design draws this as a flat three-column grid of tiles with no
/// hierarchy in it at all. That is kept as rows here because this catalogue
/// *has* a hierarchy: flattening it would either strand every sub-category or
/// show "ألبان" and "حليب" side by side as peers, and neither is an improvement
/// on an aisle sign with its shelves listed underneath.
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

  @override
  Widget build(BuildContext context) {
    final CatalogController catalog = context.watch<CatalogController>();
    final AppLocale locale = context.select<SessionController, AppLocale>(
      (SessionController session) => session.locale,
    );

    return Scaffold(
      appBar: AppBar(title: const Text('الأقسام')),
      body: SafeArea(
        child: AsyncView<List<Category>>(
          value: catalog.categories,
          onRetry: () => catalog.load(force: true),
          isEmpty: (List<Category> list) => list.isEmpty,
          empty: const AppEmptyView(
            title: 'لا توجد تصنيفات',
            icon: Icons.category_outlined,
          ),
          builder: (BuildContext context, List<Category> list) =>
              RefreshIndicator(
                onRefresh: () => catalog.load(force: true),
                child: ListView.separated(
                  padding: const EdgeInsets.fromLTRB(
                    kScreenPadding,
                    kScreenPadding,
                    kScreenPadding,
                    Space.xl3,
                  ),
                  itemCount: list.length,
                  separatorBuilder: (_, _) => const SizedBox(height: Space.lg),
                  itemBuilder: (BuildContext context, int index) =>
                      _CategoryBlock(
                        category: list[index],
                        locale: locale,
                        onOpen: (Category category) => _open(category, locale),
                      ),
                ),
              ),
        ),
      ),
    );
  }
}

class _CategoryBlock extends StatelessWidget {
  const _CategoryBlock({
    required this.category,
    required this.locale,
    required this.onOpen,
  });

  final Category category;
  final AppLocale locale;
  final void Function(Category category) onOpen;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        InkWell(
          onTap: () => onOpen(category),
          borderRadius: Radii.cardRadius,
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: Space.xs),
            child: Row(
              children: <Widget>[
                ProductImage(
                  url: category.imageUrl,
                  size: 48,
                  borderRadius: BorderRadius.circular(Radii.md),
                ),
                const SizedBox(width: Space.md),
                Expanded(
                  child: Text(
                    category.name.resolve(locale),
                    style: text.titleSmall,
                  ),
                ),
                Icon(Icons.chevron_left_rounded, color: colors.textTertiary),
              ],
            ),
          ),
        ),
        if (category.hasChildren) ...<Widget>[
          const SizedBox(height: Space.sm),
          Wrap(
            spacing: Space.sm,
            runSpacing: Space.sm,
            children: <Widget>[
              for (final Category child in category.children)
                ActionChip(
                  label: Text(child.name.resolve(locale)),
                  onPressed: () => onOpen(child),
                ),
            ],
          ),
        ],
      ],
    );
  }
}
