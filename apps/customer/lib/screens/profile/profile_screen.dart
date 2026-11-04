import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/config/env.dart';
import '../../core/money.dart';
import '../../models/branch.dart';
import '../../models/customer.dart';
import '../../state/branch_controller.dart';
import '../../state/session_controller.dart';
import '../../theme/colors.dart';
import '../../theme/tokens.dart';
import '../../ui/brand_chrome.dart';

/// The account, and the two settings that change what the rest of the app does.
///
/// Branch lives here as well as in the home app bar. It is the same selection in
/// both places - not a copy - because a customer looking for "where do I change
/// my store?" looks in settings first and in the header second.
class ProfileScreen extends StatelessWidget {
  const ProfileScreen({super.key});

  Future<void> _confirmSignOut(BuildContext context) async {
    final SessionController session = context.read<SessionController>();
    final bool? yes = await showDialog<bool>(
      context: context,
      builder: (BuildContext context) => AlertDialog(
        title: const Text('تسجيل الخروج؟'),
        content: const Text('ستحتاج إلى رمز تحقق جديد للدخول مرة أخرى.'),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('تراجع'),
          ),
          TextButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('خروج'),
          ),
        ],
      ),
    );
    if (yes ?? false) await session.signOut();
  }

  /// Opens the published policy in the browser.
  ///
  /// Both app stores require a reachable policy and a way to reach it from
  /// inside the app. The real browser rather than a webview, for the same reason
  /// the payment screen uses one: the customer gets an address bar and can see
  /// whose document they are reading.
  Future<void> _openPrivacyPolicy(BuildContext context) async {
    final ScaffoldMessengerState messenger = ScaffoldMessenger.of(context);
    final bool opened = await launchUrl(
      Uri.parse(Env.privacyPolicyUrl),
      mode: LaunchMode.externalApplication,
    ).catchError((Object _) => false);
    if (!opened) {
      messenger.showSnackBar(
        const SnackBar(content: Text('تعذر فتح المتصفح على جهازك.')),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final SessionController session = context.watch<SessionController>();
    final Branch? branch = context.watch<BranchController>().selected;
    final Customer? customer = session.customer;

    final JackColors colors = context.colors;

    return Scaffold(
      appBar: const BrandAppBar(title: Text('حسابي')),
      body: ListView(
        padding: EdgeInsets.zero,
        children: <Widget>[
          _Identity(customer: customer),
          Padding(
            padding: const EdgeInsets.fromLTRB(
              kScreenPadding,
              Space.lg,
              kScreenPadding,
              Space.xl3,
            ),
            child: Column(
              children: <Widget>[
                _Tile(
                  icon: Icons.storefront_outlined,
                  title: 'الفرع',
                  subtitle: branch?.name.ar ?? 'لم يتم الاختيار',
                  onTap: () => context.push('/branches'),
                ),
                _Tile(
                  icon: Icons.location_on_outlined,
                  title: 'عناويني',
                  subtitle: 'عناوين التوصيل المحفوظة',
                  onTap: () => context.push('/addresses'),
                ),
                _Tile(
                  icon: Icons.receipt_long_outlined,
                  title: 'طلباتي',
                  subtitle: 'سجل الطلبات والفواتير',
                  onTap: () => context.go('/orders'),
                ),
                _Tile(
                  icon: Icons.privacy_tip_outlined,
                  title: 'سياسة الخصوصية',
                  subtitle: 'ما نجمعه، ولماذا، وكم نحتفظ به',
                  onTap: () => unawaited(_openPrivacyPolicy(context)),
                ),
                if (branch != null) ...<Widget>[
                  const SizedBox(height: Space.xl),
                  _BranchFacts(branch: branch),
                ],
                const SizedBox(height: Space.xl),
                OutlinedButton.icon(
                  onPressed: () => unawaited(_confirmSignOut(context)),
                  icon: const Icon(Icons.logout_rounded, size: 18),
                  label: const Text('تسجيل الخروج'),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: colors.error,
                    minimumSize: const Size.fromHeight(ControlHeight.md),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// Who is signed in, on the brand banner the reference design puts at the top
/// of this screen.
///
/// It runs straight out of the app bar with no gap and no rounding, so the two
/// read as one purple header rather than a bar with a card stuck under it.
class _Identity extends StatelessWidget {
  const _Identity({required this.customer});

  final Customer? customer;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final Customer? person = customer;

    return Container(
      width: double.infinity,
      color: colors.primary,
      padding: const EdgeInsets.fromLTRB(
        kScreenPadding,
        0,
        kScreenPadding,
        Space.xl2,
      ),
      child: Row(
        children: <Widget>[
          CircleAvatar(
            radius: 32,
            backgroundColor: colors.onPrimary,
            child: Text(
              person == null || person.firstName.isEmpty
                  ? '؟'
                  : person.firstName.characters.first,
              style: text.headlineSmall?.copyWith(color: colors.primary),
            ),
          ),
          const SizedBox(width: Space.lg),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Text(
                  person?.fullName.isNotEmpty ?? false
                      ? person!.fullName
                      : 'عميل جاك',
                  style: text.titleMedium?.copyWith(color: colors.onPrimary),
                ),
                const SizedBox(height: Space.xxs),
                // Latin digits in an Arabic paragraph get reordered by the
                // bidi algorithm unless the run is pinned, which turns
                // +966501234567 into nonsense.
                Directionality(
                  textDirection: TextDirection.ltr,
                  child: Text(
                    person?.phone ?? '',
                    style: text.bodySmall?.copyWith(
                      color: colors.onPrimary.withValues(alpha: 0.85),
                    ),
                    textAlign: TextAlign.left,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _Tile extends StatelessWidget {
  const _Tile({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.onTap,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    return ListTile(
      contentPadding: EdgeInsets.zero,
      leading: Container(
        width: 40,
        height: 40,
        decoration: BoxDecoration(
          color: colors.primarySurface,
          borderRadius: BorderRadius.circular(Radii.md),
        ),
        child: Icon(icon, size: 20, color: colors.primary),
      ),
      title: Text(title),
      subtitle: Text(subtitle, maxLines: 1, overflow: TextOverflow.ellipsis),
      trailing: Icon(Icons.chevron_left_rounded, color: colors.textTertiary),
      onTap: onTap,
    );
  }
}

/// The branch's terms, spelled out where a customer can find them without
/// putting something in a basket to discover the minimum.
class _BranchFacts extends StatelessWidget {
  const _BranchFacts({required this.branch});

  final Branch branch;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final int? threshold = branch.freeDeliveryThreshold;

    final List<(String, String)> facts = <(String, String)>[
      ('رسوم التوصيل', formatMoney(branch.deliveryFee)),
      if (threshold != null) ('توصيل مجاني عند', formatMoney(threshold)),
      ('الحد الأدنى للطلب', formatMoney(branch.minimumOrderAmount)),
      ('وقت التجهيز', '${branch.preparationMinutes} دقيقة'),
    ];

    return Container(
      padding: const EdgeInsets.all(Space.lg),
      decoration: BoxDecoration(
        color: colors.surfaceMuted,
        borderRadius: Radii.cardRadius,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text(branch.name.ar, style: text.titleSmall),
          const SizedBox(height: Space.md),
          for (final (String label, String value) in facts)
            Padding(
              padding: const EdgeInsets.only(bottom: Space.sm),
              child: Row(
                children: <Widget>[
                  Text(
                    label,
                    style: text.bodySmall?.copyWith(
                      color: colors.textSecondary,
                    ),
                  ),
                  const Spacer(),
                  Text(value, style: text.bodySmall),
                ],
              ),
            ),
        ],
      ),
    );
  }
}
