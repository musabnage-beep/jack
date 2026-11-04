import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';

import '../app/router.dart';
import '../core/api/api_exception.dart';
import '../core/config/env.dart';
import '../core/dates.dart';
import '../core/phone.dart';
import '../models/driver_profile.dart';
import '../state/push_controller.dart';
import '../state/session_controller.dart';
import '../state/shift_controller.dart';
import '../theme/colors.dart';
import '../theme/tokens.dart';
import '../widgets/brand_chrome.dart';
import '../widgets/error_view.dart';
import '../widgets/panels.dart';

/// حسابي - who the server thinks this is.
///
/// Everything on this screen is read-only. A driver's name, phone, branch and
/// vehicle are the branch's record of an employee, not a profile they maintain;
/// the app shows them so the driver can check them and report a mistake, and the
/// correction happens in the dashboard where somebody is accountable for it.
///
/// There is no documents section and no rating. The server sends neither, and a
/// screen that showed a driver a star count the branch has never heard of would
/// be the app inventing their appraisal.
class ProfileScreen extends StatelessWidget {
  const ProfileScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final ShiftController shift = context.watch<ShiftController>();
    final DriverProfile? driver = shift.driver;

    return Scaffold(
      body: RefreshIndicator(
        onRefresh: shift.refresh,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: EdgeInsets.zero,
          children: <Widget>[
            if (driver == null)
              _Placeholder(shift: shift)
            else ...<Widget>[
              _Header(driver),
              Padding(
                padding: const EdgeInsets.all(kScreenPadding),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: <Widget>[
                    SectionCard(
                      title: 'المعلومات الشخصية',
                      padding: const EdgeInsets.symmetric(
                        horizontal: Space.lg,
                        vertical: Space.lg,
                      ),
                      child: _Facts(<_Fact>[
                        _Fact('الاسم', driver.name),
                        _Fact('رقم الجوال', formatSaudiPhoneLtr(driver.phone)),
                        _Fact(
                          'حالة الحساب',
                          driver.isActive ? 'مفعّل' : 'غير مفعّل',
                        ),
                      ]),
                    ),
                    const SizedBox(height: Space.lg),
                    SectionCard(
                      title: 'المركبة',
                      padding: const EdgeInsets.symmetric(
                        horizontal: Space.lg,
                        vertical: Space.lg,
                      ),
                      child: _Facts(<_Fact>[
                        _Fact('النوع', driver.vehicleType.label),
                        _Fact('رقم اللوحة', driver.plateNumber ?? 'غير مسجّل'),
                      ]),
                    ),
                    const SizedBox(height: Space.lg),
                    SectionCard(
                      title: 'الفرع',
                      padding: const EdgeInsets.symmetric(
                        horizontal: Space.lg,
                        vertical: Space.lg,
                      ),
                      child: _Facts(<_Fact>[
                        _Fact('الاسم', driver.branchName),
                        // The id, not a directory. A driver belongs to exactly
                        // one branch and every order they can see comes from it;
                        // the app has no branch list because a driver has no
                        // business browsing one.
                        _Fact('المعرّف', driver.branchId),
                        if (driver.lastActiveAt != null)
                          _Fact(
                            'آخر اتصال',
                            formatRelative(driver.lastActiveAt!),
                          ),
                      ]),
                    ),
                    const SizedBox(height: Space.lg),
                    SectionCard(
                      padding: EdgeInsets.symmetric(vertical: Space.xs),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: <Widget>[
                          const _NotificationsRow(),
                          NavRow(
                            icon: Icons.support_agent_outlined,
                            label: 'الدعم والمساعدة',
                            onTap: () => context.go(Routes.support),
                          ),
                          const _PrivacyRow(),
                        ],
                      ),
                    ),
                    const SizedBox(height: Space.lg),
                    const _PushNotice(),
                    const SizedBox(height: Space.lg),
                    const _SignOutButton(),
                    const SizedBox(height: Space.lg),
                    Text(
                      'الخادم: ${Env.apiUrl}',
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        color: context.colors.textTertiary,
                      ),
                      textAlign: TextAlign.center,
                    ),
                  ],
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _Placeholder extends StatelessWidget {
  const _Placeholder({required this.shift});

  final ShiftController shift;

  @override
  Widget build(BuildContext context) {
    final ApiException? error = shift.profile.errorOrNull;
    if (error != null) {
      return Padding(
        padding: const EdgeInsets.only(top: Space.xl4),
        child: ErrorView(error: error, onRetry: shift.refresh),
      );
    }
    return const Padding(
      padding: EdgeInsets.only(top: Space.xl5),
      child: Center(child: CircularProgressIndicator()),
    );
  }
}

class _Header extends StatelessWidget {
  const _Header(this.driver);

  final DriverProfile driver;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    return BrandBanner(
      child: Column(
        children: <Widget>[
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: Text(
              'حسابي',
              style: text.titleLarge?.copyWith(color: c.onBrandHeader),
            ),
          ),
          const SizedBox(height: Space.xl),
          DriverAvatar(name: driver.name, radius: 36),
          const SizedBox(height: Space.md),
          Text(
            driver.name,
            style: text.titleLarge?.copyWith(color: c.onBrandHeader),
            textAlign: TextAlign.center,
          ),
          const SizedBox(height: Space.xxs),
          Text(
            '${driver.vehicleType.label} · ${driver.branchName}',
            style: text.bodySmall?.copyWith(color: c.onBrandHeaderMuted),
            textAlign: TextAlign.center,
          ),
          const SizedBox(height: Space.md),
          Container(
            padding: const EdgeInsets.symmetric(
              horizontal: Space.md,
              vertical: Space.xs,
            ),
            decoration: BoxDecoration(
              color: c.onBrandHeader.withValues(alpha: 0.14),
              borderRadius: BorderRadius.circular(Radii.pill),
            ),
            child: Text(
              driver.availability.label,
              style: text.labelMedium?.copyWith(color: c.onBrandHeader),
            ),
          ),
        ],
      ),
    );
  }
}

class _Fact {
  const _Fact(this.label, this.value);

  final String label;
  final String value;
}

/// A label on one side, the branch's record of it on the other.
class _Facts extends StatelessWidget {
  const _Facts(this.facts);

  final List<_Fact> facts;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: <Widget>[
        for (int i = 0; i < facts.length; i++) ...<Widget>[
          if (i > 0) Divider(color: c.divider, height: Space.xl),
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Text(
                facts[i].label,
                style: text.bodySmall?.copyWith(color: c.textSecondary),
              ),
              const SizedBox(width: Space.lg),
              Expanded(
                child: Text(
                  facts[i].value,
                  style: text.bodyMedium,
                  textAlign: TextAlign.end,
                ),
              ),
            ],
          ),
        ],
      ],
    );
  }
}

/// Whether this handset can actually be reached, as a row with no action.
///
/// There is nothing to tap: the permission belongs to the operating system and
/// the project belongs to the build. Saying so plainly is the whole job.
class _NotificationsRow extends StatelessWidget {
  const _NotificationsRow();

  @override
  Widget build(BuildContext context) {
    final bool available = context.watch<PushController>().available;
    final JackColors c = context.colors;

    return NavRow(
      icon: available
          ? Icons.notifications_active_outlined
          : Icons.notifications_off_outlined,
      label: 'التنبيهات',
      trailing: Text(
        available ? 'مفعّلة' : 'غير مفعّلة',
        style: Theme.of(context).textTheme.labelMedium?.copyWith(
          color: available ? c.success : c.warning,
        ),
      ),
    );
  }
}

/// The published privacy policy, in the browser.
///
/// This app reads the driver's location in the background, which makes it the
/// one of the two that most owes its user a readable account of what is kept and
/// for how long. The row is here rather than only in a store listing because the
/// driver did not install this from a store.
class _PrivacyRow extends StatelessWidget {
  const _PrivacyRow();

  Future<void> _open(BuildContext context) async {
    final ScaffoldMessengerState messenger = ScaffoldMessenger.of(context);
    final bool opened = await launchUrl(
      Uri.parse(Env.privacyPolicyUrl),
      mode: LaunchMode.externalApplication,
    ).catchError((Object _) => false);
    if (!opened) {
      messenger.showSnackBar(
        const SnackBar(content: Text('تعذر فتح المتصفح على هذا الجهاز.')),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    return NavRow(
      icon: Icons.privacy_tip_outlined,
      label: 'سياسة الخصوصية',
      onTap: () => unawaited(_open(context)),
    );
  }
}

/// Why the notifications row says "غير مفعّلة".
///
/// Shown because the alternative is a driver who believes the phone will buzz
/// and therefore stops checking. A build with no Firebase project, a handset
/// without Play Services, and a driver who dismissed the permission prompt all
/// look identical from the inside of the app - and all three mean "pull to
/// refresh, nobody is going to tell you".
class _PushNotice extends StatelessWidget {
  const _PushNotice();

  @override
  Widget build(BuildContext context) {
    if (context.watch<PushController>().available) {
      return const SizedBox.shrink();
    }

    final JackColors c = context.colors;
    return Container(
      padding: const EdgeInsets.all(Space.lg),
      decoration: BoxDecoration(
        color: c.warningSurface,
        borderRadius: Radii.cardRadius,
      ),
      child: Row(
        children: <Widget>[
          Icon(Icons.notifications_off_outlined, color: c.warning),
          const SizedBox(width: Space.md),
          Expanded(
            child: Text(
              'التنبيهات غير مفعّلة على هذا الجهاز. ستظهر الطلبات الجديدة '
              'عند تحديث قائمة الطلبات.',
              style: Theme.of(
                context,
              ).textTheme.bodySmall?.copyWith(color: c.warning),
            ),
          ),
        ],
      ),
    );
  }
}

class _SignOutButton extends StatefulWidget {
  const _SignOutButton();

  @override
  State<_SignOutButton> createState() => _SignOutButtonState();
}

class _SignOutButtonState extends State<_SignOutButton> {
  bool _busy = false;

  Future<void> _confirm() async {
    final bool? yes = await showDialog<bool>(
      context: context,
      builder: (BuildContext context) => AlertDialog(
        title: const Text('تسجيل الخروج'),
        content: const Text(
          'سيتم إنهاء الجلسة على هذا الجهاز. لن يؤثر ذلك على حالة دوامك.',
        ),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('إلغاء'),
          ),
          TextButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('خروج'),
          ),
        ],
      ),
    );

    if (yes != true || !mounted) return;

    setState(() => _busy = true);

    // Hand the push token back first, while there is still a session to prove
    // it was this driver's. `DELETE /notifications/devices` is authenticated,
    // so after `signOut` the app can only delete the token locally and wait for
    // the server to prune it - which works, but leaves one assignment push
    // addressed to a handset the driver has walked away from.
    await context.read<PushController>().retire();
    if (!mounted) return;

    await context.read<SessionController>().signOut();
    // No navigation here. The router's redirect watches the session and moves
    // to the login screen on its own; pushing a route as well would race it.
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    return OutlinedButton.icon(
      onPressed: _busy ? null : _confirm,
      icon: const Icon(Icons.logout_rounded),
      label: const Text('تسجيل الخروج'),
      style: OutlinedButton.styleFrom(
        foregroundColor: c.error,
        side: BorderSide(color: c.error),
      ),
    );
  }
}
