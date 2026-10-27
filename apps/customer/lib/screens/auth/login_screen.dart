import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../../core/api/api_exception.dart';
import '../../core/phone.dart';
import '../../state/session_controller.dart';
import '../../theme/colors.dart';
import '../../theme/tokens.dart';
import '../../ui/buttons.dart';
import '../splash_screen.dart';

/// Sign in, which is also sign up.
///
/// There is no "register" button anywhere in this app. An account comes into
/// existence the first time a number is verified, and the server reports which
/// happened. Asking a customer to pick "login or register?" before either of
/// you knows the answer only produces a wrong choice and an error message.
class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final TextEditingController _phone = TextEditingController();
  final GlobalKey<FormState> _form = GlobalKey<FormState>();
  String? _serverError;

  @override
  void dispose() {
    _phone.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!(_form.currentState?.validate() ?? false)) return;

    // Normalised before it leaves the screen. "0512345678" and "+966512345678"
    // are the same person, and the resend timer, the rate limiter and the OTP
    // record are all keyed on the string that is sent.
    final String? phone = normaliseSaudiPhone(_phone.text);
    if (phone == null) return;

    setState(() => _serverError = null);
    try {
      final DateTime expiresAt = await context
          .read<SessionController>()
          .requestOtp(phone);
      if (!mounted) return;
      await context.push<void>(
        '/verify',
        extra: OtpArguments(phone: phone, expiresAt: expiresAt),
      );
    } on ApiException catch (error) {
      if (!mounted) return;
      setState(() => _serverError = error.fieldError('phone') ?? error.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    return Scaffold(
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(kScreenPadding),
          child: Form(
            key: _form,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: <Widget>[
                const SizedBox(height: Space.xl5),
                const Center(child: JackWordmark(size: 72, onDark: false)),
                const SizedBox(height: Space.lg),
                const JackLogotype(onDark: false),
                const SizedBox(height: Space.xl3),
                Text('أهلاً بك في جاك ماركت', style: text.headlineSmall),
                const SizedBox(height: Space.sm),
                Text(
                  'أدخل رقم جوالك وسنرسل لك رمز تحقق',
                  style: text.bodyMedium?.copyWith(color: colors.textSecondary),
                ),
                const SizedBox(height: Space.xl3),
                TextFormField(
                  controller: _phone,
                  keyboardType: TextInputType.phone,
                  autofillHints: const <String>[AutofillHints.telephoneNumber],
                  textDirection: TextDirection.ltr,
                  inputFormatters: <TextInputFormatter>[
                    // Digits, a leading +, and the separators people naturally
                    // type. Everything else is stripped before validation, so
                    // "05 12 34 56 78" is accepted rather than scolded.
                    FilteringTextInputFormatter.allow(RegExp(r'[\d+\s\-()]')),
                    LengthLimitingTextInputFormatter(20),
                  ],
                  decoration: InputDecoration(
                    labelText: 'رقم الجوال',
                    hintText: '05XXXXXXXX',
                    hintTextDirection: TextDirection.ltr,
                    prefixIcon: const Icon(Icons.phone_iphone_rounded),
                    errorText: _serverError,
                  ),
                  validator: (String? value) {
                    if (value == null || value.trim().isEmpty) {
                      return 'أدخل رقم جوالك';
                    }
                    if (!isValidSaudiPhone(value)) {
                      return 'رقم جوال سعودي غير صحيح';
                    }
                    return null;
                  },
                  onFieldSubmitted: (_) => _submit(),
                ),
                const SizedBox(height: Space.xl),
                AppButton(label: 'إرسال رمز التحقق', onPressed: _submit),
                const SizedBox(height: Space.xl),
                Text(
                  'بالمتابعة فإنك توافق على شروط الاستخدام وسياسة الخصوصية',
                  textAlign: TextAlign.center,
                  style: text.labelSmall?.copyWith(color: colors.textTertiary),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Carried to the verification screen so it does not have to ask for the number
/// again, and so its countdown runs off the server's expiry rather than a guess.
class OtpArguments {
  const OtpArguments({required this.phone, required this.expiresAt});

  final String phone;
  final DateTime expiresAt;
}
