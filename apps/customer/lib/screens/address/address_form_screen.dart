import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../../core/api/api_exception.dart';
import '../../core/labels.dart';
import '../../core/location.dart';
import '../../core/phone.dart';
import '../../data/address_repository.dart';
import '../../models/address.dart';
import '../../models/common.dart';
import '../../models/enums.dart';
import '../../state/address_controller.dart';
import '../../state/session_controller.dart';
import '../../theme/colors.dart';
import '../../theme/tokens.dart';
import '../../ui/buttons.dart';
import '../../ui/state_views.dart';

/// Add or edit a delivery address.
///
/// The pin is mandatory and the form says so. Coverage is decided by straight-
/// line distance from the branch, so an address with no coordinates cannot be
/// checked against a delivery radius - it would sail through this screen and be
/// refused at the last step of checkout, which is the worst possible place to
/// find out.
class AddressFormScreen extends StatefulWidget {
  const AddressFormScreen({super.key, this.address});

  /// Null when adding.
  final Address? address;

  @override
  State<AddressFormScreen> createState() => _AddressFormScreenState();
}

class _AddressFormScreenState extends State<AddressFormScreen> {
  final GlobalKey<FormState> _form = GlobalKey<FormState>();

  late final TextEditingController _recipientName;
  late final TextEditingController _recipientPhone;
  late final TextEditingController _city;
  late final TextEditingController _district;
  late final TextEditingController _street;
  late final TextEditingController _buildingNo;
  late final TextEditingController _apartmentNo;
  late final TextEditingController _additionalNumber;
  late final TextEditingController _postalCode;
  late final TextEditingController _notes;

  late AddressLabel _label;
  late bool _isDefault;
  Coordinates? _coordinates;

  bool _locating = false;
  ApiException? _failure;

  @override
  void initState() {
    super.initState();
    final Address? existing = widget.address;
    final String? phone = context.read<SessionController>().customer?.phone;

    _recipientName = TextEditingController(
      text:
          existing?.recipientName ??
          context.read<SessionController>().customer?.fullName ??
          '',
    );
    _recipientPhone = TextEditingController(
      text: existing?.recipientPhone ?? phone ?? '',
    );
    _city = TextEditingController(text: existing?.city ?? '');
    _district = TextEditingController(text: existing?.district ?? '');
    _street = TextEditingController(text: existing?.street ?? '');
    _buildingNo = TextEditingController(text: existing?.buildingNo ?? '');
    _apartmentNo = TextEditingController(text: existing?.apartmentNo ?? '');
    _additionalNumber = TextEditingController(
      text: existing?.additionalNumber ?? '',
    );
    _postalCode = TextEditingController(text: existing?.postalCode ?? '');
    _notes = TextEditingController(text: existing?.notes ?? '');

    _label = existing?.label ?? AddressLabel.home;
    _isDefault = existing?.isDefault ?? false;
    _coordinates = existing == null
        ? null
        : Coordinates(
            latitude: existing.latitude,
            longitude: existing.longitude,
          );
  }

  @override
  void dispose() {
    for (final TextEditingController controller in <TextEditingController>[
      _recipientName,
      _recipientPhone,
      _city,
      _district,
      _street,
      _buildingNo,
      _apartmentNo,
      _additionalNumber,
      _postalCode,
      _notes,
    ]) {
      controller.dispose();
    }
    super.dispose();
  }

  Future<void> _useCurrentLocation() async {
    setState(() => _locating = true);
    final LocationResult result = await const LocationService().current();
    if (!mounted) return;

    setState(() {
      _locating = false;
      _coordinates = result.coordinates ?? _coordinates;
    });

    final LocationFailure? failure = result.failure;
    if (failure == null) return;

    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(failure.message),
        action: failure == LocationFailure.deniedForever
            ? SnackBarAction(
                label: 'الإعدادات',
                onPressed: () =>
                    unawaited(const LocationService().openSettings()),
              )
            : null,
      ),
    );
  }

  Future<void> _save() async {
    final Coordinates? at = _coordinates;
    if (!(_form.currentState?.validate() ?? false)) return;
    if (at == null) {
      setState(
        () => _failure = const ApiException(
          statusCode: 0,
          code: 'COORDINATES_REQUIRED',
          message: 'حدّد موقع العنوان على الخريطة أولاً.',
        ),
      );
      return;
    }

    final AddressController addresses = context.read<AddressController>();
    final GoRouter router = GoRouter.of(context);
    final Address? existing = widget.address;

    final AddressDraft draft = AddressDraft(
      label: _label,
      recipientName: _recipientName.text.trim(),
      // The validator has already refused anything unnormalisable; the fallback
      // exists only to satisfy the type, never to send a malformed number.
      recipientPhone:
          normaliseSaudiPhone(_recipientPhone.text) ??
          stripPhoneSeparators(_recipientPhone.text),
      city: _city.text.trim(),
      district: _district.text.trim(),
      street: _street.text.trim(),
      coordinates: at,
      buildingNo: _buildingNo.text,
      apartmentNo: _apartmentNo.text,
      additionalNumber: _additionalNumber.text,
      postalCode: _postalCode.text,
      notes: _notes.text,
      isDefault: _isDefault,
    );

    setState(() => _failure = null);
    try {
      if (existing == null) {
        await addresses.create(draft);
      } else {
        await addresses.update(existing.id, draft);
      }
      router.pop(true);
    } on ApiException catch (error) {
      if (!mounted) return;
      // A 422 carries per-field messages; anything else is a single banner.
      // Re-validating makes the form read `_failure` and paint the fields.
      setState(() => _failure = error);
      _form.currentState?.validate();
    }
  }

  String? _required(String? value, String label) =>
      (value == null || value.trim().isEmpty) ? 'أدخل $label' : null;

  @override
  Widget build(BuildContext context) {
    final bool editing = widget.address != null;
    final ApiException? failure = _failure;

    return Scaffold(
      appBar: AppBar(title: Text(editing ? 'تعديل العنوان' : 'عنوان جديد')),
      body: SafeArea(
        child: Form(
          key: _form,
          child: ListView(
            padding: const EdgeInsets.all(kScreenPadding),
            children: <Widget>[
              if (failure != null && failure.details.isEmpty) ...<Widget>[
                AppNotice(
                  text: failure.message,
                  tone: NoticeTone.error,
                  icon: Icons.error_outline_rounded,
                ),
                const SizedBox(height: Space.lg),
              ],
              _LabelPicker(
                value: _label,
                onChanged: (AddressLabel value) =>
                    setState(() => _label = value),
              ),
              const SizedBox(height: Space.lg),
              _Field(
                controller: _recipientName,
                label: 'اسم المستلم',
                error: failure?.fieldError('recipientName'),
                validator: (String? v) => _required(v, 'اسم المستلم'),
                textInputAction: TextInputAction.next,
              ),
              _Field(
                controller: _recipientPhone,
                label: 'جوال المستلم',
                hint: '05XXXXXXXX',
                keyboardType: TextInputType.phone,
                ltr: true,
                inputFormatters: <TextInputFormatter>[
                  FilteringTextInputFormatter.allow(RegExp(r'[\d+\s\-()]')),
                ],
                error: failure?.fieldError('recipientPhone'),
                validator: (String? v) => isValidSaudiPhone(v ?? '')
                    ? null
                    : 'أدخل رقم جوال سعودي صحيح',
                textInputAction: TextInputAction.next,
              ),
              _Field(
                controller: _city,
                label: 'المدينة',
                error: failure?.fieldError('city'),
                validator: (String? v) => _required(v, 'المدينة'),
                textInputAction: TextInputAction.next,
              ),
              _Field(
                controller: _district,
                label: 'الحي',
                error: failure?.fieldError('district'),
                validator: (String? v) => _required(v, 'الحي'),
                textInputAction: TextInputAction.next,
              ),
              _Field(
                controller: _street,
                label: 'الشارع',
                error: failure?.fieldError('street'),
                validator: (String? v) => _required(v, 'الشارع'),
                textInputAction: TextInputAction.next,
              ),
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Expanded(
                    child: _Field(
                      controller: _buildingNo,
                      label: 'رقم المبنى',
                      optional: true,
                      error: failure?.fieldError('buildingNo'),
                      textInputAction: TextInputAction.next,
                    ),
                  ),
                  const SizedBox(width: Space.md),
                  Expanded(
                    child: _Field(
                      controller: _apartmentNo,
                      label: 'رقم الشقة',
                      optional: true,
                      error: failure?.fieldError('apartmentNo'),
                      textInputAction: TextInputAction.next,
                    ),
                  ),
                ],
              ),
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Expanded(
                    child: _Field(
                      controller: _additionalNumber,
                      label: 'الرقم الإضافي',
                      optional: true,
                      ltr: true,
                      keyboardType: TextInputType.number,
                      error: failure?.fieldError('additionalNumber'),
                      textInputAction: TextInputAction.next,
                    ),
                  ),
                  const SizedBox(width: Space.md),
                  Expanded(
                    child: _Field(
                      controller: _postalCode,
                      label: 'الرمز البريدي',
                      optional: true,
                      ltr: true,
                      keyboardType: TextInputType.number,
                      error: failure?.fieldError('postalCode'),
                      textInputAction: TextInputAction.next,
                    ),
                  ),
                ],
              ),
              _Field(
                controller: _notes,
                label: 'ملاحظات للمندوب',
                optional: true,
                maxLines: 3,
                error: failure?.fieldError('notes'),
              ),
              const SizedBox(height: Space.md),
              _PinRow(
                coordinates: _coordinates,
                busy: _locating,
                onLocate: () => unawaited(_useCurrentLocation()),
              ),
              const SizedBox(height: Space.lg),
              SwitchListTile.adaptive(
                contentPadding: EdgeInsets.zero,
                value: _isDefault,
                onChanged: (bool value) => setState(() => _isDefault = value),
                title: const Text('اجعله العنوان الافتراضي'),
              ),
              const SizedBox(height: Space.lg),
              AppButton(
                label: editing ? 'حفظ التعديلات' : 'حفظ العنوان',
                onPressed: _save,
              ),
              const SizedBox(height: Space.xl2),
            ],
          ),
        ),
      ),
    );
  }
}

class _LabelPicker extends StatelessWidget {
  const _LabelPicker({required this.value, required this.onChanged});

  final AddressLabel value;
  final void Function(AddressLabel value) onChanged;

  @override
  Widget build(BuildContext context) => Wrap(
    spacing: Space.sm,
    children: <Widget>[
      for (final AddressLabel label in AddressLabel.values)
        ChoiceChip(
          label: Text(label.label),
          avatar: Icon(label.icon, size: 16),
          selected: value == label,
          onSelected: (_) => onChanged(label),
        ),
    ],
  );
}

class _Field extends StatelessWidget {
  const _Field({
    required this.controller,
    required this.label,
    this.hint,
    this.error,
    this.validator,
    this.keyboardType,
    this.inputFormatters,
    this.textInputAction,
    this.maxLines = 1,
    this.optional = false,
    this.ltr = false,
  });

  final TextEditingController controller;
  final String label;
  final String? hint;

  /// A server-side message for this field, from a 422's `details`.
  final String? error;

  final String? Function(String?)? validator;
  final TextInputType? keyboardType;
  final List<TextInputFormatter>? inputFormatters;
  final TextInputAction? textInputAction;
  final int maxLines;
  final bool optional;

  /// Numbers and phone entry read left to right even in an Arabic form.
  final bool ltr;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: Space.md),
    child: TextFormField(
      controller: controller,
      keyboardType: keyboardType,
      inputFormatters: inputFormatters,
      textInputAction: textInputAction,
      maxLines: maxLines,
      textDirection: ltr ? TextDirection.ltr : null,
      // The server's message wins: it knows the rule that was actually
      // broken, and repeating a local guess beside it would be two answers
      // to one question.
      validator: (String? value) => error ?? validator?.call(value),
      decoration: InputDecoration(
        labelText: optional ? '$label (اختياري)' : label,
        hintText: hint,
        errorText: error,
      ),
    ),
  );
}

/// The map pin, as coordinates plus a button to fill them.
///
/// There is no map widget here. A tile provider is a key, a bill and a network
/// dependency on a screen that only needs one pair of numbers, and the device's
/// own GPS answers the question the checkout will ask.
class _PinRow extends StatelessWidget {
  const _PinRow({
    required this.coordinates,
    required this.busy,
    required this.onLocate,
  });

  final Coordinates? coordinates;
  final bool busy;
  final VoidCallback onLocate;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final Coordinates? at = coordinates;

    return Container(
      padding: const EdgeInsets.all(Space.lg),
      decoration: BoxDecoration(
        color: at == null ? colors.warningSurface : colors.successSurface,
        borderRadius: Radii.cardRadius,
      ),
      child: Row(
        children: <Widget>[
          Icon(
            at == null
                ? Icons.location_searching_rounded
                : Icons.where_to_vote_rounded,
            size: 20,
            color: at == null ? colors.warning : colors.success,
          ),
          const SizedBox(width: Space.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Text(
                  at == null ? 'موقع العنوان مطلوب' : 'تم تحديد الموقع',
                  style: text.labelMedium?.copyWith(
                    color: at == null ? colors.warning : colors.success,
                  ),
                ),
                if (at != null)
                  Directionality(
                    textDirection: TextDirection.ltr,
                    child: Text(
                      '${at.latitude.toStringAsFixed(5)}, '
                      '${at.longitude.toStringAsFixed(5)}',
                      style: text.labelSmall?.copyWith(
                        color: colors.textSecondary,
                      ),
                    ),
                  ),
              ],
            ),
          ),
          TextButton.icon(
            onPressed: busy ? null : onLocate,
            icon: busy
                ? const SizedBox.square(
                    dimension: 16,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.my_location_rounded, size: 18),
            label: Text(at == null ? 'تحديد' : 'تحديث'),
          ),
        ],
      ),
    );
  }
}
