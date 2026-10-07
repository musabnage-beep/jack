import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../../core/api/api_exception.dart';
import '../../state/session_controller.dart';
import '../../theme/colors.dart';
import '../../theme/tokens.dart';
import '../../ui/buttons.dart';

/// Asked once, immediately after a first successful verification.
///
/// Only the name is required. An email is genuinely optional here - the account
/// is the phone number, receipts go to the app, and a mandatory address a
/// customer does not want to give is a field that gets filled with nonsense.
class ProfileSetupScreen extends StatefulWidget {
  const ProfileSetupScreen({super.key});

  @override
  State<ProfileSetupScreen> createState() => _ProfileSetupScreenState();
}

class _ProfileSetupScreenState extends State<ProfileSetupScreen> {
  final GlobalKey<FormState> _form = GlobalKey<FormState>();
  final TextEditingController _name = TextEditingController();
  final TextEditingController _email = TextEditingController();
  Map<String, List<String>> _fieldErrors = const <String, List<String>>{};
  String? _error;

  @override
  void dispose() {
    _name.dispose();
    _email.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!(_form.currentState?.validate() ?? false)) return;

    setState(() {
      _error = null;
      _fieldErrors = const <String, List<String>>{};
    });

    try {
      await context.read<SessionController>().completeProfile(
        fullName: _name.text.trim(),
        email: _email.text.trim(),
      );
      if (!mounted) return;
      context.go('/');
    } on ApiException catch (error) {
      if (!mounted) return;
      setState(() {
        // 422 with `details` means a field can be highlighted; anything else is
        // a state refusal that belongs above the form, not beside an input.
        _fieldErrors = error.details;
        _error = error.details.isEmpty ? error.message : null;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    return Scaffold(
      appBar: AppBar(title: const Text('أكمل بياناتك')),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(kScreenPadding),
          child: Form(
            key: _form,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: <Widget>[
                const SizedBox(height: Space.lg),
                Text('ما اسمك؟', style: text.headlineSmall),
                const SizedBox(height: Space.sm),
                Text(
                  'سنستخدمه على طلباتك وعند التوصيل',
                  style: text.bodyMedium?.copyWith(color: colors.textSecondary),
                ),
                const SizedBox(height: Space.xl2),
                TextFormField(
                  controller: _name,
                  textCapitalization: TextCapitalization.words,
                  autofillHints: const <String>[AutofillHints.name],
                  decoration: InputDecoration(
                    labelText: 'الاسم الكامل',
                    prefixIcon: const Icon(Icons.person_outline_rounded),
                    errorText: _fieldErrors['fullName']?.first,
                  ),
                  validator: (String? value) =>
                      (value == null || value.trim().length < 2)
                      ? 'أدخل اسمك'
                      : null,
                ),
                const SizedBox(height: Space.lg),
                TextFormField(
                  controller: _email,
                  keyboardType: TextInputType.emailAddress,
                  autofillHints: const <String>[AutofillHints.email],
                  decoration: InputDecoration(
                    labelText: 'البريد الإلكتروني (اختياري)',
                    prefixIcon: const Icon(Icons.alternate_email_rounded),
                    errorText: _fieldErrors['email']?.first,
                  ),
                  validator: (String? value) {
                    final String email = value?.trim() ?? '';
                    if (email.isEmpty) return null;
                    return email.contains('@') && email.contains('.')
                        ? null
                        : 'بريد إلكتروني غير صحيح';
                  },
                ),
                if (_error != null) ...<Widget>[
                  const SizedBox(height: Space.lg),
                  Text(
                    _error!,
                    style: text.bodySmall?.copyWith(color: colors.error),
                  ),
                ],
                const SizedBox(height: Space.xl2),
                AppButton(label: 'متابعة', onPressed: _submit),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
