import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../../core/api/api_exception.dart';
import '../../core/dates.dart';
import '../../core/phone.dart';
import '../../data/auth_repository.dart';
import '../../state/session_controller.dart';
import '../../theme/colors.dart';
import '../../theme/tokens.dart';
import '../../theme/typography.dart';
import '../../ui/buttons.dart';
import 'login_screen.dart';

/// Entering the six-digit code.
///
/// The resend countdown runs off the server's `expiresAt`, not off a timer
/// started here. A client-side clock drifts, survives a backgrounded app badly,
/// and would happily offer "resend" a second before the API's own window
/// refuses it - which reads to the customer as the button being broken.
class VerifyScreen extends StatefulWidget {
  const VerifyScreen({required this.arguments, super.key});

  final OtpArguments arguments;

  @override
  State<VerifyScreen> createState() => _VerifyScreenState();
}

class _VerifyScreenState extends State<VerifyScreen> {
  static const int _codeLength = 6;

  final TextEditingController _code = TextEditingController();
  final FocusNode _focus = FocusNode();

  late DateTime _expiresAt = widget.arguments.expiresAt;
  Timer? _ticker;
  Duration _remaining = Duration.zero;
  String? _error;
  bool _verifying = false;

  @override
  void initState() {
    super.initState();
    _startCountdown();
    // The keyboard should already be up: there is exactly one thing to do here.
    WidgetsBinding.instance.addPostFrameCallback((_) => _focus.requestFocus());
  }

  @override
  void dispose() {
    _ticker?.cancel();
    _code.dispose();
    _focus.dispose();
    super.dispose();
  }

  void _startCountdown() {
    _ticker?.cancel();
    _tick();
    _ticker = Timer.periodic(const Duration(seconds: 1), (_) => _tick());
  }

  void _tick() {
    final Duration left = _expiresAt.toUtc().difference(DateTime.now().toUtc());
    if (left.isNegative || left == Duration.zero) {
      _ticker?.cancel();
    }
    if (!mounted) return;
    setState(() => _remaining = left.isNegative ? Duration.zero : left);
  }

  Future<void> _verify() async {
    final String code = _code.text.trim();
    if (code.length != _codeLength || _verifying) return;

    setState(() {
      _verifying = true;
      _error = null;
    });

    try {
      final OtpResult result = await context
          .read<SessionController>()
          .verifyOtp(widget.arguments.phone, code);
      if (!mounted) return;

      // A brand-new account has a verified phone and no name. Sending it
      // straight to the home screen would produce orders addressed to nobody.
      context.go(result.customer.needsProfile ? '/profile-setup' : '/');
    } on ApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _verifying = false;
        _error = error.message;
        // Wrong code: clear the boxes so the next attempt starts from empty
        // rather than making the customer delete six digits by hand.
        if (error.code == ErrorCodes.otpInvalid) _code.clear();
      });
    } on ApiExceptionMissingRefreshToken {
      if (!mounted) return;
      setState(() {
        _verifying = false;
        _error = 'تعذر إكمال تسجيل الدخول. حاول مرة أخرى.';
      });
    }
  }

  Future<void> _resend() async {
    setState(() => _error = null);
    try {
      final DateTime expiresAt = await context
          .read<SessionController>()
          .requestOtp(widget.arguments.phone);
      if (!mounted) return;
      setState(() {
        _expiresAt = expiresAt;
        _code.clear();
      });
      _startCountdown();
    } on ApiException catch (error) {
      if (!mounted) return;
      setState(() => _error = error.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final bool canResend = _remaining == Duration.zero;

    return Scaffold(
      appBar: AppBar(title: const Text('رمز التحقق')),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(kScreenPadding),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              const SizedBox(height: Space.xl),
              Text('أدخل الرمز المرسل إلى', style: text.titleMedium),
              const SizedBox(height: Space.xs),
              Text(
                formatSaudiPhone(widget.arguments.phone),
                textDirection: TextDirection.ltr,
                style: text.bodyMedium?.copyWith(
                  color: colors.textSecondary,
                  fontFeatures: tabularFigures,
                ),
              ),
              const SizedBox(height: Space.xl3),
              _CodeField(
                controller: _code,
                focusNode: _focus,
                length: _codeLength,
                hasError: _error != null,
                onCompleted: _verify,
              ),
              if (_error != null) ...<Widget>[
                const SizedBox(height: Space.md),
                Text(
                  _error!,
                  textAlign: TextAlign.center,
                  style: text.bodySmall?.copyWith(color: colors.error),
                ),
              ],
              const SizedBox(height: Space.xl2),
              AppButton(label: 'تأكيد', onPressed: _verifying ? null : _verify),
              const SizedBox(height: Space.lg),
              Center(
                child: canResend
                    ? TextButton(
                        onPressed: _resend,
                        child: const Text('إعادة إرسال الرمز'),
                      )
                    : Text(
                        'يمكنك طلب رمز جديد بعد ${formatCountdown(_remaining)}',
                        style: text.bodySmall?.copyWith(
                          color: colors.textSecondary,
                          fontFeatures: tabularFigures,
                        ),
                      ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Six boxes over one real field.
///
/// A row of six separate [TextField]s looks the same and behaves worse: SMS
/// autofill delivers the whole code at once and has nowhere to put it, paste
/// fills only the first box, and backspace across a boundary needs hand-written
/// focus juggling. This is one field, hidden, with the boxes painted from its
/// value.
class _CodeField extends StatelessWidget {
  const _CodeField({
    required this.controller,
    required this.focusNode,
    required this.length,
    required this.hasError,
    required this.onCompleted,
  });

  final TextEditingController controller;
  final FocusNode focusNode;
  final int length;
  final bool hasError;
  final Future<void> Function() onCompleted;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;

    return Stack(
      alignment: Alignment.center,
      children: <Widget>[
        // The real input, invisible but focusable and autofillable.
        SizedBox(
          height: ControlHeight.lg,
          child: TextField(
            controller: controller,
            focusNode: focusNode,
            keyboardType: TextInputType.number,
            autofillHints: const <String>[AutofillHints.oneTimeCode],
            maxLength: length,
            showCursor: false,
            enableInteractiveSelection: false,
            style: const TextStyle(color: Colors.transparent, height: 0.01),
            decoration: const InputDecoration(
              counterText: '',
              border: InputBorder.none,
              enabledBorder: InputBorder.none,
              focusedBorder: InputBorder.none,
              filled: false,
            ),
            inputFormatters: <TextInputFormatter>[
              FilteringTextInputFormatter.digitsOnly,
            ],
            onChanged: (String value) {
              if (value.length == length) onCompleted();
            },
          ),
        ),
        // The boxes, which are decoration and take no input of their own.
        IgnorePointer(
          child: ListenableBuilder(
            listenable: controller,
            builder: (BuildContext context, _) {
              final String value = controller.text;
              return Row(
                mainAxisAlignment: MainAxisAlignment.center,
                // Always left-to-right: a verification code is a sequence of
                // digits, and the first one typed must appear in the first box
                // even in an otherwise right-to-left screen.
                textDirection: TextDirection.ltr,
                children: <Widget>[
                  for (int i = 0; i < length; i++)
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: Space.xs),
                      child: Container(
                        width: 44,
                        height: ControlHeight.lg,
                        alignment: Alignment.center,
                        decoration: BoxDecoration(
                          color: colors.surfaceMuted,
                          borderRadius: BorderRadius.circular(Radii.md),
                          border: Border.all(
                            color: hasError
                                ? colors.error
                                : i == value.length
                                ? colors.focusRing
                                : colors.border,
                            width: i == value.length && !hasError ? 2 : 1,
                          ),
                        ),
                        child: Text(
                          i < value.length ? value[i] : '',
                          style: Theme.of(context).textTheme.headlineSmall
                              ?.copyWith(fontFeatures: tabularFigures),
                        ),
                      ),
                    ),
                ],
              );
            },
          ),
        ),
      ],
    );
  }
}
