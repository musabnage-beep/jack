import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';

import '../core/api/api_exception.dart';
import '../core/dates.dart';
import '../core/phone.dart';
import '../data/auth_repository.dart';
import '../models/auth_user.dart';
import '../state/login_controller.dart';
import '../state/session_controller.dart';
import '../theme/colors.dart';
import '../theme/tokens.dart';
import '../theme/typography.dart';
import '../widgets/brand_chrome.dart';

/// Phone number, then code. Nothing else.
///
/// There is no password field, no registration link and no "continue as guest".
/// A driver exists because a branch created them; this screen only proves that
/// the person holding the phone is that driver.
class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  late final LoginController _login;
  final TextEditingController _phone = TextEditingController();
  final TextEditingController _code = TextEditingController();

  @override
  void initState() {
    super.initState();
    _login = LoginController(context.read<AuthRepository>());
  }

  @override
  void dispose() {
    _login.dispose();
    _phone.dispose();
    _code.dispose();
    super.dispose();
  }

  Future<void> _requestCode() async {
    if (await _login.requestCode(_phone.text)) _code.clear();
  }

  Future<void> _submitCode() async {
    final AuthUser? user = await _login.submitCode(_code.text);
    if (user == null) {
      // Wrong or expired: clear the field so the next attempt starts clean
      // rather than requiring the driver to delete six digits first.
      _code.clear();
      return;
    }
    if (!mounted) return;
    context.read<SessionController>().adopt(user);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: ListenableBuilder(
          listenable: _login,
          builder: (BuildContext context, Widget? child) =>
              SingleChildScrollView(
                padding: const EdgeInsets.all(kScreenPadding),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 420),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: <Widget>[
                      const SizedBox(height: Space.xl3),
                      const BrandLockup(),
                      const SizedBox(height: Space.xl2),
                      const _DeliveryMark(),
                      const SizedBox(height: Space.xl2),
                      Text(
                        'تطبيق السائق',
                        style: Theme.of(context).textTheme.titleLarge,
                        textAlign: TextAlign.center,
                      ),
                      const SizedBox(height: Space.xs),
                      Text(
                        'سجّل الدخول للمتابعة',
                        style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                          color: context.colors.textSecondary,
                        ),
                        textAlign: TextAlign.center,
                      ),
                      const SizedBox(height: Space.xl2),
                      // Only when the server ended the session, and only until
                      // the driver signs in again.
                      if (context.watch<SessionController>().expired)
                        const _ExpiredNotice(),
                      const SizedBox(height: Space.xl),
                      if (_login.step == LoginStep.phone)
                        _PhoneStep(
                          controller: _phone,
                          login: _login,
                          onSubmit: _requestCode,
                        )
                      else
                        _CodeStep(
                          controller: _code,
                          login: _login,
                          onSubmit: _submitCode,
                        ),
                    ],
                  ),
                ),
              ),
        ),
      ),
    );
  }
}

/// The illustration band the references put between the lockup and the form.
///
/// A van on a pale green field, drawn from the icon set rather than shipped as
/// artwork. It carries no information - it is there so the first screen of the
/// app is not a wordmark above an empty text field - which is also why it is
/// hidden from screen readers rather than given a label to read out.
class _DeliveryMark extends StatelessWidget {
  const _DeliveryMark();

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;

    return ExcludeSemantics(
      child: Container(
        height: 132,
        decoration: BoxDecoration(
          color: c.primarySurface,
          borderRadius: Radii.cardRadius,
        ),
        alignment: Alignment.center,
        child: Icon(Icons.local_shipping_rounded, size: 72, color: c.primary),
      ),
    );
  }
}

class _PhoneStep extends StatelessWidget {
  const _PhoneStep({
    required this.controller,
    required this.login,
    required this.onSubmit,
  });

  final TextEditingController controller;
  final LoginController login;
  final Future<void> Function() onSubmit;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: <Widget>[
        Text('رقم الجوال', style: Theme.of(context).textTheme.titleMedium),
        const SizedBox(height: Space.sm),
        Text(
          'أدخل الرقم المسجّل لدى فرعك. سنرسل رمز تحقق من أربع إلى ست خانات.',
          style: Theme.of(
            context,
          ).textTheme.bodySmall?.copyWith(color: context.colors.textSecondary),
        ),
        const SizedBox(height: Space.xl),
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Expanded(
              child: TextField(
                controller: controller,
                enabled: !login.busy,
                keyboardType: TextInputType.phone,
                textDirection: TextDirection.ltr,
                autofillHints: const <String>[AutofillHints.telephoneNumber],
                style: const TextStyle(fontFeatures: tabularFigures),
                inputFormatters: <TextInputFormatter>[
                  FilteringTextInputFormatter.allow(RegExp(r'[0-9+\s]')),
                  LengthLimitingTextInputFormatter(16),
                ],
                decoration: const InputDecoration(hintText: '05X XXX XXXX'),
                onSubmitted: (String _) => onSubmit(),
              ),
            ),
            const SizedBox(width: Space.sm),
            const _CountryCode(),
          ],
        ),
        if (login.error != null) ...<Widget>[
          const SizedBox(height: Space.md),
          _ErrorText(login.error!),
        ],
        const SizedBox(height: Space.xl),
        FilledButton(
          onPressed: login.busy ? null : onSubmit,
          child: login.busy
              ? const _ButtonSpinner()
              : const Text('إرسال رمز التحقق'),
        ),
      ],
    );
  }
}

/// The dialling code beside the phone field.
///
/// The references draw it as a dropdown. It is not one here, because Jack
/// operates in one country and every driver in the system has a `+966` number:
/// a chevron that opens a list with a single row in it would be a control that
/// lies about what it does. The field itself still accepts a typed `+`, so a
/// number pasted in full E.164 form is not rejected.
class _CountryCode extends StatelessWidget {
  const _CountryCode();

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;

    return Container(
      height: ControlHeight.md,
      padding: const EdgeInsets.symmetric(horizontal: Space.md),
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: c.surfaceMuted,
        borderRadius: Radii.fieldRadius,
        border: Border.all(color: c.border),
      ),
      child: Text(
        '+966',
        textDirection: TextDirection.ltr,
        style: Theme.of(context).textTheme.bodyMedium?.copyWith(
          color: c.textSecondary,
          fontFeatures: tabularFigures,
        ),
      ),
    );
  }
}

class _CodeStep extends StatelessWidget {
  const _CodeStep({
    required this.controller,
    required this.login,
    required this.onSubmit,
  });

  final TextEditingController controller;
  final LoginController login;
  final Future<void> Function() onSubmit;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final Duration toResend = login.timeToResend;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: <Widget>[
        Text('رمز التحقق', style: Theme.of(context).textTheme.titleMedium),
        const SizedBox(height: Space.sm),
        Row(
          children: <Widget>[
            Expanded(
              child: Text(
                'أُرسل إلى ${formatSaudiPhoneLtr(login.phone ?? '')}',
                style: Theme.of(
                  context,
                ).textTheme.bodySmall?.copyWith(color: c.textSecondary),
              ),
            ),
            TextButton(
              onPressed: login.busy ? null : login.editPhone,
              child: const Text('تغيير'),
            ),
          ],
        ),
        const SizedBox(height: Space.lg),
        TextField(
          controller: controller,
          enabled: !login.busy,
          autofocus: true,
          keyboardType: TextInputType.number,
          textAlign: TextAlign.center,
          textDirection: TextDirection.ltr,
          autofillHints: const <String>[AutofillHints.oneTimeCode],
          style: Theme.of(context).textTheme.headlineSmall?.copyWith(
            letterSpacing: 8,
            fontFeatures: tabularFigures,
          ),
          inputFormatters: <TextInputFormatter>[
            FilteringTextInputFormatter.digitsOnly,
            LengthLimitingTextInputFormatter(6),
          ],
          decoration: const InputDecoration(hintText: '------'),
          onChanged: (String value) {
            login.clearError();
            if (value.length == 6 && !login.busy) onSubmit();
          },
        ),
        if (login.error != null) ...<Widget>[
          const SizedBox(height: Space.md),
          _ErrorText(login.error!),
        ],
        const SizedBox(height: Space.lg),
        FilledButton(
          onPressed: login.busy ? null : onSubmit,
          child: login.busy ? const _ButtonSpinner() : const Text('تأكيد'),
        ),
        const SizedBox(height: Space.sm),
        TextButton(
          onPressed: login.canResend ? login.resend : null,
          child: Text(
            login.canResend
                ? 'إعادة إرسال الرمز'
                : 'يمكن إعادة الإرسال بعد ${formatCountdown(toResend)}',
          ),
        ),
      ],
    );
  }
}

/// Why this screen appeared without being asked for.
///
/// A revoked or expired refresh token drops the driver here mid-shift. Without a
/// line explaining it, the app looks like it crashed and lost their deliveries,
/// and the driver phones the branch to ask what happened to the order they were
/// halfway through. Nothing was lost: the orders are on the server and signing
/// in again brings them back, which is exactly what this says.
class _ExpiredNotice extends StatelessWidget {
  const _ExpiredNotice();

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;

    return Container(
      padding: const EdgeInsets.all(Space.md),
      decoration: BoxDecoration(
        color: c.warningSurface,
        borderRadius: BorderRadius.circular(Radii.sm),
      ),
      child: Row(
        children: <Widget>[
          Icon(Icons.lock_clock_outlined, size: 18, color: c.warning),
          const SizedBox(width: Space.sm),
          Expanded(
            child: Text(
              'انتهت صلاحية الجلسة. سجّل الدخول مرة أخرى؛ طلباتك محفوظة.',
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

/// A refusal, worded by its code rather than by its prose.
///
/// The three OTP failures need three different next steps: a wrong code invites
/// another try, an expired one invites a resend, and an exhausted attempt budget
/// invites waiting. Flattening them into "فشل تسجيل الدخول" would leave a driver
/// pressing the same button.
class _ErrorText extends StatelessWidget {
  const _ErrorText(this.error);

  final ApiException error;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final String hint = switch (error.code) {
      ErrorCodes.otpExpired => 'انتهت صلاحية الرمز. اطلب رمزاً جديداً.',
      ErrorCodes.otpTooManyAttempts =>
        'تم تجاوز عدد المحاولات. انتظر قليلاً ثم اطلب رمزاً جديداً.',
      ErrorCodes.rateLimitExceeded =>
        'محاولات كثيرة. انتظر قليلاً ثم أعد المحاولة.',
      _ => error.message,
    };

    return Container(
      padding: const EdgeInsets.symmetric(
        horizontal: Space.md,
        vertical: Space.md,
      ),
      decoration: BoxDecoration(
        color: c.errorSurface,
        borderRadius: BorderRadius.circular(Radii.sm),
      ),
      child: Row(
        children: <Widget>[
          Icon(Icons.error_outline, size: 18, color: c.error),
          const SizedBox(width: Space.sm),
          Expanded(
            child: Text(
              hint,
              style: Theme.of(
                context,
              ).textTheme.bodySmall?.copyWith(color: c.error),
            ),
          ),
        ],
      ),
    );
  }
}

class _ButtonSpinner extends StatelessWidget {
  const _ButtonSpinner();

  @override
  Widget build(BuildContext context) => SizedBox(
    width: 20,
    height: 20,
    child: CircularProgressIndicator(
      strokeWidth: 2,
      color: context.colors.onPrimary,
    ),
  );
}
