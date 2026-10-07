import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../../data/catalog_repository.dart';
import '../../models/branch.dart';
import '../../models/catalog.dart';
import '../../models/enums.dart';
import '../../state/branch_controller.dart';
import '../../state/catalog_controller.dart';
import '../../state/session_controller.dart';
import '../../theme/colors.dart';
import '../../theme/tokens.dart';
import '../../ui/product_image.dart';
import '../../ui/state_views.dart';
import '../../ui/status_badge.dart';
import '../catalog/product_grid.dart';

/// The shop front.
///
/// Everything above the grid is about one question - *which store am I in?* - and
/// everything below it is that store's shelves. The branch is a button in the app
/// bar rather than a setting buried in the profile, because it changes every
/// price on the screen and the customer needs to see which one is answering.
class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  ProductListController? _controller;
  String? _branchId;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      unawaited(context.read<CatalogController>().load());
      unawaited(context.read<BranchController>().refreshSelected());
    });
  }

  @override
  void dispose() {
    _controller?.dispose();
    super.dispose();
  }

  /// Rebuilt from scratch on a branch change rather than re-queried.
  ///
  /// The pages already loaded were priced by the old store, and appending the
  /// new store's page two to them would produce a grid with two price lists in
  /// it. Disposing is cheaper to reason about than reconciling.
  ProductListController _controllerFor(String branchId) {
    final ProductListController? existing = _controller;
    if (existing != null && _branchId == branchId) return existing;

    existing?.dispose();
    _branchId = branchId;
    return _controller = ProductListController(
      repository: context.read<CatalogRepository>(),
      branchId: branchId,
    );
  }

  @override
  Widget build(BuildContext context) {
    final BranchController branches = context.watch<BranchController>();
    final Branch? branch = branches.selected;

    return Scaffold(
      appBar: AppBar(
        titleSpacing: kScreenPadding,
        title: _BranchTitle(branch: branch),
        actions: <Widget>[
          IconButton(
            icon: const Icon(Icons.search_rounded),
            tooltip: 'بحث',
            onPressed: () => context.push('/search'),
          ),
        ],
      ),
      body: SafeArea(
        child: branch == null
            ? AppEmptyView(
                title: 'اختر فرعاً للبدء',
                description: 'الأسعار والتوفر تختلف من فرع إلى آخر',
                icon: Icons.storefront_outlined,
                action: FilledButton(
                  onPressed: () => context.push('/branches'),
                  child: const Text('اختر الفرع'),
                ),
              )
            : ChangeNotifierProvider<ProductListController>.value(
                value: _controllerFor(branch.id),
                child: ProductGrid(
                  controller: _controllerFor(branch.id),
                  header: const _HomeHeader(),
                ),
              ),
      ),
    );
  }
}

/// The branch button in the app bar: which store, and whether it is open.
///
/// `isOpenNow` only arrives on the branch *detail* response, so it is null until
/// [BranchController.refreshSelected] has run. Null renders as nothing rather
/// than as "closed" - guessing wrong in that direction tells a customer the shop
/// is shut when it is not.
class _BranchTitle extends StatelessWidget {
  const _BranchTitle({required this.branch});

  final Branch? branch;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final Branch? current = branch;

    return InkWell(
      onTap: () => context.push('/branches'),
      borderRadius: BorderRadius.circular(Radii.md),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: Space.xs),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: <Widget>[
            Icon(Icons.storefront_rounded, size: 20, color: colors.primary),
            const SizedBox(width: Space.sm),
            Flexible(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: <Widget>[
                  Text(
                    'التسوق من',
                    style: text.labelSmall?.copyWith(
                      color: colors.textTertiary,
                    ),
                  ),
                  Text(
                    current?.name.ar ?? 'اختر الفرع',
                    style: text.titleSmall,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                ],
              ),
            ),
            const SizedBox(width: Space.xs),
            Icon(
              Icons.expand_more_rounded,
              size: 20,
              color: colors.textSecondary,
            ),
            if (current?.isOpenNow == false) ...<Widget>[
              const SizedBox(width: Space.sm),
              const InfoPill(
                text: 'مغلق الآن',
                tone: PillTone.warning,
                icon: Icons.schedule_rounded,
              ),
            ],
          ],
        ),
      ),
    );
  }
}

/// The category strip above the grid.
class _HomeHeader extends StatelessWidget {
  const _HomeHeader();

  @override
  Widget build(BuildContext context) {
    final CatalogController catalog = context.watch<CatalogController>();
    final AppLocale locale = context.select<SessionController, AppLocale>(
      (SessionController session) => session.locale,
    );
    final List<Category> categories =
        catalog.categories.valueOrNull ?? <Category>[];

    if (categories.isEmpty) return const SizedBox(height: Space.md);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Padding(
          padding: const EdgeInsets.fromLTRB(
            kScreenPadding,
            Space.md,
            kScreenPadding,
            Space.sm,
          ),
          child: Row(
            children: <Widget>[
              Expanded(
                child: Text(
                  'تسوّق حسب التصنيف',
                  style: Theme.of(context).textTheme.titleSmall,
                ),
              ),
              TextButton(
                onPressed: () => context.go('/categories'),
                child: const Text('الكل'),
              ),
            ],
          ),
        ),
        SizedBox(
          height: 104,
          child: ListView.separated(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: kScreenPadding),
            itemCount: categories.length,
            separatorBuilder: (_, _) => const SizedBox(width: Space.md),
            itemBuilder: (BuildContext context, int index) =>
                _CategoryTile(category: categories[index], locale: locale),
          ),
        ),
        const Padding(
          padding: EdgeInsets.fromLTRB(kScreenPadding, Space.xl, 0, 0),
          child: Text('كل المنتجات'),
        ),
      ],
    );
  }
}

class _CategoryTile extends StatelessWidget {
  const _CategoryTile({required this.category, required this.locale});

  final Category category;
  final AppLocale locale;

  @override
  Widget build(BuildContext context) {
    final String name = category.name.resolve(locale);

    return SizedBox(
      width: 76,
      child: InkWell(
        onTap: () => context.push(
          Uri(
            path: '/products',
            queryParameters: <String, String>{
              'categoryId': category.id,
              'title': name,
            },
          ).toString(),
        ),
        borderRadius: BorderRadius.circular(Radii.md),
        child: Column(
          children: <Widget>[
            ProductImage(
              url: category.imageUrl,
              size: 60,
              borderRadius: BorderRadius.circular(Radii.pill),
            ),
            const SizedBox(height: Space.xs),
            Text(
              name,
              style: Theme.of(context).textTheme.labelSmall,
              textAlign: TextAlign.center,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
            ),
          ],
        ),
      ),
    );
  }
}
