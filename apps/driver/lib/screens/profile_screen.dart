import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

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
import '../widgets/error_view.dart';
import '../widgets/status_pill.dart';

/// حسابي - who the server thinks this is.
///
/// Everything on this screen is read-only. A driver's name, phone, branch and
/// vehicle are the branch's record of an employee, not a profile they maintain;
/// the app shows them so the driver can check them and report a mistake, and the
/// correction happens in the dashboard where somebody is accountable for it.
class ProfileScreen extends StatelessWidget {
  const ProfileScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final ShiftController shift = context.watch<ShiftController>();
    final DriverProfile? driver = shift.driver;

    return Scaffold(
      appBar: AppBar(title: const Text('حسابي')),
      body: RefreshIndicator(
        onRefresh: shift.refresh,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.all(kScreenPadding),
          children: <Widget>[
            if (driver == null)
              _Placeholder(shift: shift)
            else ...<Widget>[
              _Header(driver),
              const SizedBox(height: Space.xl),
              _Section(
                title: 'بيانات الحساب',
                rows: <_Row>[
                  _Row('الاسم', driver.name),
                  _Row('رقم الجوال', formatSaudiPhone(driver.phone)),
                  _Row('حالة الحساب', driver.isActive ? 'مفعّل' : 'غير مفعّل'),
                ],
              ),
              const SizedBox(height: Space.lg),
              _Section(
                title: 'المركبة',
                rows: <_Row>[
                  _Row('النوع', driver.vehicleType.label),
                  _Row('رقم اللوحة', driver.plateNumber ?? 'غير مسجّل'),
                ],
              ),
              const SizedBox(height: Space.lg),
              _Section(
                title: 'الفرع',
                rows: <_Row>[
                  // The id, not a name. A driver belongs to exactly one branch
                  // and every order they can see comes from it; the app has no
                  // branch directory because a driver has no business browsing
                  // one.
                  _Row('معرّف الفرع', driver.branchId),
                  if (driver.lastActiveAt != null)
                    _Row('آخر اتصال', formatRelative(driver.lastActiveAt!)),
                ],
              ),
              const SizedBox(height: Space.lg),
              const _SupportTile(),
              const SizedBox(height: Space.lg),
              const _PushStatus(),
              const SizedBox(height: Space.xl2),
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
    return Column(
      children: <Widget>[
        CircleAvatar(
          radius: 36,
          backgroundColor: c.primarySurface,
          child: Text(
            driver.name.characters.first,
            style: Theme.of(
              context,
            ).textTheme.headlineSmall?.copyWith(color: c.onPrimarySurface),
          ),
        ),
        const SizedBox(height: Space.md),
        Text(driver.name, style: Theme.of(context).textTheme.titleLarge),
        const SizedBox(height: Space.sm),
        AvailabilityPill(driver.availability),
      ],
    );
  }
}

class _Row {
  const _Row(this.label, this.value);

  final String label;
  final String value;
}

class _Section extends StatelessWidget {
  const _Section({required this.title, required this.rows});

  final String title;
  final List<_Row> rows;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Text(title, style: text.labelMedium?.copyWith(color: c.textSecondary)),
        const SizedBox(height: Space.sm),
        Card(
          child: Padding(
            padding: const EdgeInsets.symmetric(
              horizontal: Space.lg,
              vertical: Space.sm,
            ),
            child: Column(
              children: <Widget>[
                for (int i = 0; i < rows.length; i++) ...<Widget>[
                  if (i > 0) Divider(color: c.divider, height: 1),
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: Space.md),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        Text(
                          rows[i].label,
                          style: text.bodySmall?.copyWith(
                            color: c.textSecondary,
                          ),
                        ),
                        const SizedBox(width: Space.lg),
                        Expanded(
                          child: Text(
                            rows[i].value,
                            style: text.bodyMedium,
                            textAlign: TextAlign.end,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
      ],
    );
  }
}

/// The way in to الدعم والمساعدة.
class _SupportTile extends StatelessWidget {
  const _SupportTile();

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    return Card(
      child: ListTile(
        leading: Icon(Icons.support_agent_outlined, color: c.onPrimarySurface),
        title: const Text('الدعم والمساعدة'),
        subtitle: Text(
          'أرقام وقنوات التواصل المعتمدة',
          style: Theme.of(
            context,
          ).textTheme.bodySmall?.copyWith(color: c.textSecondary),
        ),
        trailing: Icon(Icons.chevron_left_rounded, color: c.textTertiary),
        onTap: () => context.go(Routes.support),
      ),
    );
  }
}

/// Whether this handset can actually be reached.
///
/// Shown because the alternative is a driver who believes the phone will buzz
/// and therefore stops checking. A build with no Firebase project, a handset
/// without Play Services, and a driver who dismissed the permission prompt all
/// look identical from the inside of the app - and all three mean "pull to
/// refresh, nobody is going to tell you".
class _PushStatus extends StatelessWidget {
  const _PushStatus();

  @override
  Widget build(BuildContext context) {
    final bool available = context.watch<PushController>().available;
    if (available) return const SizedBox.shrink();

    final JackColors c = context.colors;
    return Card(
      color: c.warningSurface,
      child: Padding(
        padding: const EdgeInsets.all(Space.lg),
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
