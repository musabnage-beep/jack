import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/api/api_exception.dart';
import '../../core/config/env.dart';
import '../../core/money.dart';
import '../../models/branch.dart';
import '../../models/customer.dart';
import '../../state/branch_controller.dart';
import '../../state/session_controller.dart';
import '../../theme/colors.dart';
import '../../theme/tokens.dart';

/// The account, and the two settings that change what the rest of the app does.
///
/// Branch lives here as well as in the home app bar. It is the same selection in
/// both places - not a copy - because a customer looking for "where do I change
/// my store?" looks in settings first and in the header second.
class ProfileScreen extends StatefulWidget {
  const ProfileScreen({super.key});

  @override
  State<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends State<ProfileScreen> {
  /// Deletion is the one action on this screen that cannot be taken twice. The
  /// request is not idempotent - a replay finds the row already gone and 404s -
  /// so a second tap while the first is in flight would report a failure for a
  /// deletion that in fact succeeded.
  bool _deleting = false;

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

  /// Closing the account from inside the app.
  ///
  /// Required to exist here by App Store Guideline 5.1.1(v) - an app that can
  /// create an account must be able to close one - and it is the PDPL erasure
  /// request in the only form a customer will ever actually use.
  ///
  /// The dialog names what survives as well as what goes. Promising that
  /// everything disappears and then keeping the invoices, which Saudi tax rules
  /// require, would be the kind of claim the published policy has to contradict.
  Future<void> _confirmDeleteAccount(BuildContext context) async {
    if (_deleting) return;

    final SessionController session = context.read<SessionController>();
    final ScaffoldMessengerState messenger = ScaffoldMessenger.of(context);

    final bool? yes = await showDialog<bool>(
      context: context,
      builder: (BuildContext context) => AlertDialog(
        title: const Text('حذف الحساب نهائياً؟'),
        content: const Text(
          'سيتم تسجيل خروجك من كل الأجهزة، وحذف رقم جوالك وعناوينك المحفوظة. '
          'تبقى فواتير طلباتك السابقة محفوظة لدينا لأن الأنظمة الضريبية تلزمنا بذلك. '
          'لا يمكن التراجع عن هذا الإجراء.',
        ),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('تراجع'),
          ),
          TextButton(
            onPressed: () => Navigator.of(context).pop(true),
            style: TextButton.styleFrom(foregroundColor: context.colors.error),
            child: const Text('حذف الحساب'),
          ),
        ],
      ),
    );

    if (!(yes ?? false)) return;

    setState(() => _deleting = true);
    try {
      // On success the session goes anonymous and the router takes this screen
      // away, which is why the `mounted` check below is not optional.
      await session.deleteAccount();
    } on ApiException catch (error) {
      messenger.showSnackBar(SnackBar(content: Text(_deleteRefusal(error))));
    } finally {
      if (mounted) setState(() => _deleting = false);
    }
  }

  /// Why the deletion was refused, in Arabic.
  ///
  /// The server's message is English and written for a developer reading a log,
  /// so only the network one - which this app composes itself - is shown as-is.
  /// The open-order case is singled out because it is the only refusal the
  /// customer can do something about.
  String _deleteRefusal(ApiException error) => switch (error.code) {
    ErrorCodes.accountHasOpenOrders =>
      'لديك طلب لم يكتمل بعد. أكمله أو ألغه ثم حاول مرة أخرى.',
    ErrorCodes.network => error.message,
    _ => 'تعذر حذف الحساب. حاول مرة أخرى لاحقاً.',
  };

  @override
  Widget build(BuildContext context) {
    final SessionController session = context.watch<SessionController>();
    final Branch? branch = context.watch<BranchController>().selected;
    final Customer? customer = session.customer;

    final JackColors colors = context.colors;

    // No app bar. The reference draws this screen as a purple field running up
    // behind the status bar with a white sheet pulled over its lower half -
    // there is no title row at all, and the tab bar underneath already says
    // which screen this is. A [BrandAppBar] here produced a purple strip, a
    // purple identity block and a seam between them that no amount of matching
    // the two fills would hide.
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle.light,
      child: Scaffold(
        backgroundColor: colors.primary,
        body: Column(
          children: <Widget>[
            _Identity(customer: customer),
            Expanded(
              child: Container(
                width: double.infinity,
                decoration: BoxDecoration(
                  color: colors.surface,
                  borderRadius: const BorderRadius.vertical(
                    top: Radius.circular(Radii.xl2),
                  ),
                ),
                clipBehavior: Clip.antiAlias,
                child: ListView(
                  padding: const EdgeInsets.only(
                    top: Space.sm,
                    bottom: Space.xl3,
                  ),
                  children: <Widget>[
                    _Tile(
                      icon: Icons.storefront_outlined,
                      title: 'الفرع',
                      // The one row that keeps a value beside it. Which store
                      // is answering changes every price in the app, and a row
                      // that only says "الفرع" makes the customer open it to
                      // find out whether it is the one they wanted.
                      value: branch?.name.ar ?? 'لم يتم الاختيار',
                      onTap: () => context.push('/branches'),
                    ),
                    _Tile(
                      icon: Icons.location_on_outlined,
                      title: 'عناويني',
                      onTap: () => context.push('/addresses'),
                    ),
                    _Tile(
                      icon: Icons.shopping_bag_outlined,
                      title: 'طلباتي',
                      onTap: () => context.go('/orders'),
                    ),
                    _Tile(
                      icon: Icons.privacy_tip_outlined,
                      title: 'سياسة الخصوصية',
                      onTap: () => unawaited(_openPrivacyPolicy(context)),
                    ),
                    Padding(
                      padding: const EdgeInsets.fromLTRB(
                        kScreenPadding,
                        Space.xl,
                        kScreenPadding,
                        0,
                      ),
                      child: Column(
                        children: <Widget>[
                          if (branch != null) ...<Widget>[
                            _BranchFacts(branch: branch),
                            const SizedBox(height: Space.xl),
                          ],
                          OutlinedButton.icon(
                            onPressed: _deleting
                                ? null
                                : () => unawaited(_confirmSignOut(context)),
                            icon: const Icon(Icons.logout_rounded, size: 18),
                            label: const Text('تسجيل الخروج'),
                            style: OutlinedButton.styleFrom(
                              foregroundColor: colors.error,
                              minimumSize: const Size.fromHeight(
                                ControlHeight.md,
                              ),
                            ),
                          ),
                          const SizedBox(height: Space.sm),
                          // A plain text button, under sign-out and without a
                          // border, so it is reachable in two taps as the store
                          // guideline requires but is not the thing a thumb
                          // finds by accident.
                          TextButton(
                            onPressed: _deleting
                                ? null
                                : () =>
                                      unawaited(_confirmDeleteAccount(context)),
                            style: TextButton.styleFrom(
                              foregroundColor: colors.textSecondary,
                              minimumSize: const Size.fromHeight(
                                ControlHeight.md,
                              ),
                            ),
                            child: Text(
                              _deleting ? 'جارٍ الحذف…' : 'حذف الحساب',
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Who is signed in, on the purple field the reference puts at the top of this
/// screen.
///
/// Flat, not a gradient: this is the one block of brand colour that fills a
/// third of a screen, and at that size the ramp the app bar uses reads as a
/// printing fault. It paints its own status-bar inset rather than sitting under
/// a [SafeArea], because the colour has to run to the top of the glass - a
/// white strip above a purple header is the exact seam this screen had.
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
      padding: EdgeInsets.fromLTRB(
        kScreenPadding,
        MediaQuery.viewPaddingOf(context).top + Space.xl2,
        kScreenPadding,
        Space.xl2,
      ),
      // Avatar at the left, identity to its right - the same left-to-right
      // chrome the location bar and the tab bar are pinned to, and what every
      // reference screen draws.
      child: Directionality(
        textDirection: TextDirection.ltr,
        child: Row(
          children: <Widget>[
            CircleAvatar(
              radius: 30,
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
                    textDirection: TextDirection.rtl,
                  ),
                  const SizedBox(height: Space.xxs),
                  // Latin digits in an Arabic paragraph get reordered by the
                  // bidi algorithm unless the run is pinned, which turns
                  // +966501234567 into nonsense.
                  Text(
                    person?.phone ?? '',
                    style: text.bodyMedium?.copyWith(
                      color: colors.onPrimary.withValues(alpha: 0.85),
                    ),
                    textAlign: TextAlign.left,
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// One row of the account list: outline glyph, label, chevron.
///
/// No tinted square behind the icon and no second line under the label. The
/// reference's list is seven identical single-line rows separated by hairlines,
/// and the version this replaced - a 40pt lilac chip and a sentence of
/// explanation on every row - was three times the height for the same four
/// destinations.
class _Tile extends StatelessWidget {
  const _Tile({
    required this.icon,
    required this.title,
    required this.onTap,
    this.value,
  });

  final IconData icon;
  final String title;

  /// Optional, and only the branch row uses it. Printed quietly at the end of
  /// the row rather than under the label, so the row stays one line tall.
  final String? value;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final String? trailing = value;

    return Semantics(
      button: true,
      label: trailing == null ? title : '$title، $trailing',
      excludeSemantics: true,
      child: InkWell(
        onTap: onTap,
        child: Directionality(
          textDirection: TextDirection.ltr,
          child: Padding(
            // Space.md, not Space.lg: with a 24pt line of `bodyLarge` inside,
            // 16 either side builds a 56pt row, and seven of those make a list
            // that scrolls where the reference's fits on one screen.
            padding: const EdgeInsets.symmetric(
              horizontal: kScreenPadding,
              vertical: Space.md,
            ),
            child: Row(
              children: <Widget>[
                Icon(icon, size: 22, color: colors.textPrimary),
                const SizedBox(width: Space.lg),
                Text(
                  title,
                  style: Theme.of(context).textTheme.bodyLarge,
                  textDirection: TextDirection.rtl,
                ),
                // One flexible child between the label and the chevron, not a
                // [Spacer] *and* a [Flexible]. Two flex children split the free
                // space half each, and a loose [Flexible] that then uses less
                // than its half leaves the remainder at the end of the row -
                // which pushed this row's chevron a finger's width in from the
                // edge every other row's chevron lines up on.
                if (trailing == null)
                  const Spacer()
                else
                  Expanded(
                    child: Padding(
                      padding: const EdgeInsets.only(
                        left: Space.lg,
                        right: Space.sm,
                      ),
                      child: Text(
                        trailing,
                        style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          color: colors.textSecondary,
                        ),
                        textDirection: TextDirection.rtl,
                        textAlign: TextAlign.right,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                  ),
                Icon(
                  Icons.chevron_right_rounded,
                  size: 22,
                  color: colors.textTertiary,
                ),
              ],
            ),
          ),
        ),
      ),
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
