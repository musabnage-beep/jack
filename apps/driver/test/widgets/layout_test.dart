import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:jack_driver/models/earnings.dart';
import 'package:jack_driver/models/order.dart';
import 'package:jack_driver/theme/app_theme.dart';
import 'package:jack_driver/theme/tokens.dart';
import 'package:jack_driver/widgets/brand_chrome.dart';
import 'package:jack_driver/widgets/order_card.dart';
import 'package:jack_driver/widgets/panels.dart';

import '../support/fixtures.dart';

/// Handsets a Jack driver actually turns up with.
///
/// 320x568 is the floor: a Galaxy A-series in display-zoom, which is what a
/// branch hands to a new courier. 360x640 is the median Android phone, and the
/// two larger entries are a current Pixel and a phablet.
const List<(String, Size)> _phones = <(String, Size)>[
  ('320x568', Size(320, 568)),
  ('360x640', Size(360, 640)),
  ('411x731', Size(411, 731)),
  ('480x1066', Size(480, 1066)),
];

/// The system text size a driver might be running.
///
/// 1.0 is the default, 1.6 is the app's own ceiling, and 3.0 is the largest
/// Android will offer - it must come out as 1.6, because that is what the clamp
/// in `DriverApp` is for.
const List<double> _scales = <double>[1.0, 1.6, 3.0];

/// Everything the chrome has to fit: a green bar with an order number under it,
/// the four tabs, and the widest widgets the body is built from.
///
/// Deliberately all on one page. These are the pieces whose widths compete -
/// the status pill against the order number, the three stat tiles against each
/// other, the three period labels against the pill they divide - and a page
/// that showed them one at a time would never catch the competition.
class _Chrome extends StatelessWidget {
  const _Chrome({required this.order});

  final Order order;

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: BrandAppBar(title: 'تفاصيل الطلب', subtitle: order.orderNumber),
    bottomNavigationBar: DriverTabBar(selectedIndex: 2, onSelected: (int _) {}),
    body: ListView(
      padding: const EdgeInsets.all(kScreenPadding),
      children: <Widget>[
        OrderCard(order: order, onTap: () {}),
        const SizedBox(height: Space.md),
        Row(
          children: <Widget>[
            const Expanded(
              child: StatTile(
                icon: Icons.local_shipping_outlined,
                value: '١٢',
                label: 'توصيلات اليوم',
              ),
            ),
            const SizedBox(width: Space.md),
            const Expanded(
              child: StatTile(
                icon: Icons.payments_outlined,
                value: '٢٤٥٠٠٠٠ ر.س',
                label: 'أرباح هذا الشهر',
              ),
            ),
            const SizedBox(width: Space.md),
            Expanded(
              child: StatTile(
                icon: Icons.account_balance_wallet_outlined,
                value: '١٢٥٠ ر.س',
                label: 'نقد غير مُسلّم',
                tone: Theme.of(context).colorScheme.error,
              ),
            ),
          ],
        ),
        const SizedBox(height: Space.md),
        PillSwitch<EarningsPeriod>(
          values: EarningsPeriod.values,
          selected: EarningsPeriod.week,
          labelOf: (EarningsPeriod value) => value.label,
          onChanged: (EarningsPeriod _) {},
        ),
        const SizedBox(height: Space.md),
        const SectionCard(
          title: 'بيانات العميل',
          child: InfoRow(
            icon: Icons.location_on_outlined,
            label: 'عنوان التوصيل',
            value: 'حي العليا، شارع الملك فهد، مبنى ١٢، شقة ٣',
            secondary: 'الدور الثاني، بجوار الصيدلية',
          ),
        ),
        const SizedBox(height: Space.md),
        const MetricRow(
          label: 'نقد مُحصّل لم يُسلّم للفرع',
          value: '١٢٥٠٠ ر.س',
          icon: Icons.account_balance_wallet_outlined,
          emphasised: true,
        ),
        const NavRow(icon: Icons.description_outlined, label: 'بيانات المركبة'),
      ],
    ),
  );
}

void main() {
  /// Pinned to Arabic and clamped at 1.6x, exactly as `DriverApp` builds it. A
  /// layout test under the default locale would lay out left-to-right and so
  /// measure a screen nobody uses.
  Future<void> pumpChrome(
    WidgetTester tester, {
    required Size size,
    required double scale,
  }) async {
    tester.view.devicePixelRatio = 1.0;
    tester.view.physicalSize = size;
    tester.platformDispatcher.textScaleFactorTestValue = scale;
    addTearDown(tester.view.reset);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light(),
        locale: const Locale('ar'),
        supportedLocales: const <Locale>[Locale('ar'), Locale('en')],
        localizationsDelegates: const <LocalizationsDelegate<Object>>[
          GlobalMaterialLocalizations.delegate,
          GlobalWidgetsLocalizations.delegate,
          GlobalCupertinoLocalizations.delegate,
        ],
        builder: (BuildContext context, Widget? child) =>
            MediaQuery.withClampedTextScaling(
              maxScaleFactor: 1.6,
              child: child ?? const SizedBox.shrink(),
            ),
        home: _Chrome(order: Order.fromJson(orderJson())),
      ),
    );
    await tester.pumpAndSettle();
  }

  for (final (String name, Size size) in _phones) {
    for (final double scale in _scales) {
      testWidgets('lays out on $name at ${scale}x text', (
        WidgetTester tester,
      ) async {
        await pumpChrome(tester, size: size, scale: scale);

        // A `RenderFlex` that overran its row reports here. On a driver's phone
        // the same condition is a black-and-yellow stripe over the address.
        expect(tester.takeException(), isNull);
      });

      testWidgets('shows all four tab labels on $name at ${scale}x', (
        WidgetTester tester,
      ) async {
        // The words are the navigation here - four icons alone would not tell
        // a driver which one pays them - so every label has to be on screen at
        // every size, which is what `alwaysShow` buys and what a future tweak
        // to the bar's height or label behaviour could silently take away.
        //
        // Only presence is asserted, not width. The font `flutter test` ships
        // gives every glyph a full em, so these Arabic labels measure several
        // times their real width and wrap; a width assertion here would be
        // measuring the test font rather than the bar.
        await pumpChrome(tester, size: size, scale: scale);

        final Rect bar = tester.getRect(find.byType(NavigationBar));
        expect(bar.top, greaterThanOrEqualTo(0));
        expect(bar.bottom, lessThanOrEqualTo(size.height));

        for (final String label in <String>[
          'الرئيسية',
          'الطلبات',
          'المستحقات',
          'حسابي',
        ]) {
          expect(
            find.text(label),
            findsOneWidget,
            reason: '"$label" is missing from the bar',
          );
        }
      });
    }
  }
}
