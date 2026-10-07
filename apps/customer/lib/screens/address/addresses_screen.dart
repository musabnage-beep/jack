import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../../core/api/api_exception.dart';
import '../../core/labels.dart';
import '../../models/address.dart';
import '../../state/address_controller.dart';
import '../../theme/colors.dart';
import '../../theme/tokens.dart';
import '../../ui/async_view.dart';
import '../../ui/state_views.dart';
import '../../ui/status_badge.dart';

/// Saved delivery addresses.
///
/// [selecting] turns the list into a picker: the same rows, but a tap returns
/// the address to the checkout that pushed this screen instead of opening the
/// editor. One screen, because a separate picker would be this list with the
/// edit affordances deleted and would drift from it within a release.
class AddressesScreen extends StatefulWidget {
  const AddressesScreen({super.key, this.selecting = false});

  final bool selecting;

  @override
  State<AddressesScreen> createState() => _AddressesScreenState();
}

class _AddressesScreenState extends State<AddressesScreen> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      unawaited(context.read<AddressController>().load());
    });
  }

  Future<void> _openEditor([Address? address]) async {
    final bool? saved = await context.push<bool>(
      '/addresses/edit',
      extra: address,
    );
    if ((saved ?? false) && mounted) {
      await context.read<AddressController>().load(force: true);
    }
  }

  Future<void> _confirmRemove(Address address) async {
    final AddressController addresses = context.read<AddressController>();
    final ScaffoldMessengerState messenger = ScaffoldMessenger.of(context);

    final bool? yes = await showDialog<bool>(
      context: context,
      builder: (BuildContext context) => AlertDialog(
        title: const Text('حذف العنوان؟'),
        content: Text(address.summary),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('تراجع'),
          ),
          TextButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('حذف'),
          ),
        ],
      ),
    );
    if (!(yes ?? false)) return;

    try {
      await addresses.remove(address.id);
    } on ApiException catch (error) {
      messenger.showSnackBar(SnackBar(content: Text(error.message)));
    }
  }

  Future<void> _makeDefault(Address address) async {
    final AddressController addresses = context.read<AddressController>();
    final ScaffoldMessengerState messenger = ScaffoldMessenger.of(context);
    try {
      await addresses.setDefault(address.id);
    } on ApiException catch (error) {
      messenger.showSnackBar(SnackBar(content: Text(error.message)));
    }
  }

  @override
  Widget build(BuildContext context) {
    final AddressController addresses = context.watch<AddressController>();

    return Scaffold(
      appBar: AppBar(
        title: Text(widget.selecting ? 'اختر عنوان التوصيل' : 'عناويني'),
      ),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => unawaited(_openEditor()),
        icon: const Icon(Icons.add_location_alt_outlined),
        label: const Text('عنوان جديد'),
      ),
      body: SafeArea(
        child: AsyncView<List<Address>>(
          value: addresses.addresses,
          onRetry: () => addresses.load(force: true),
          isEmpty: (List<Address> list) => list.isEmpty,
          empty: AppEmptyView(
            title: 'لا توجد عناوين محفوظة',
            description: 'أضف عنواناً لنتمكن من التوصيل إليك',
            icon: Icons.location_off_outlined,
            action: FilledButton(
              onPressed: () => unawaited(_openEditor()),
              child: const Text('أضف عنواناً'),
            ),
          ),
          builder: (BuildContext context, List<Address> list) =>
              RefreshIndicator(
                onRefresh: () => addresses.load(force: true),
                child: ListView.separated(
                  padding: const EdgeInsets.fromLTRB(
                    kScreenPadding,
                    kScreenPadding,
                    kScreenPadding,
                    Space.xl6,
                  ),
                  itemCount: list.length,
                  separatorBuilder: (_, _) => const SizedBox(height: Space.md),
                  itemBuilder: (BuildContext context, int index) {
                    final Address address = list[index];
                    return _AddressCard(
                      address: address,
                      onTap: widget.selecting
                          ? () => context.pop(address)
                          : () => unawaited(_openEditor(address)),
                      onEdit: () => unawaited(_openEditor(address)),
                      onRemove: () => unawaited(_confirmRemove(address)),
                      onMakeDefault: address.isDefault
                          ? null
                          : () => unawaited(_makeDefault(address)),
                    );
                  },
                ),
              ),
        ),
      ),
    );
  }
}

class _AddressCard extends StatelessWidget {
  const _AddressCard({
    required this.address,
    required this.onTap,
    required this.onEdit,
    required this.onRemove,
    required this.onMakeDefault,
  });

  final Address address;
  final VoidCallback onTap;
  final VoidCallback onEdit;
  final VoidCallback onRemove;
  final VoidCallback? onMakeDefault;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    return Material(
      color: colors.surface,
      borderRadius: Radii.cardRadius,
      child: InkWell(
        onTap: onTap,
        borderRadius: Radii.cardRadius,
        child: Container(
          padding: const EdgeInsets.all(Space.lg),
          decoration: BoxDecoration(
            borderRadius: Radii.cardRadius,
            border: Border.all(
              color: address.isDefault ? colors.primary : colors.border,
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Row(
                children: <Widget>[
                  Icon(address.label.icon, size: 18, color: colors.primary),
                  const SizedBox(width: Space.sm),
                  Text(address.label.label, style: text.titleSmall),
                  const SizedBox(width: Space.sm),
                  if (address.isDefault)
                    const InfoPill(
                      text: 'الافتراضي',
                      tone: PillTone.success,
                      icon: Icons.star_rounded,
                    ),
                  const Spacer(),
                  PopupMenuButton<String>(
                    onSelected: (String action) => switch (action) {
                      'edit' => onEdit(),
                      'default' => onMakeDefault?.call(),
                      _ => onRemove(),
                    },
                    itemBuilder: (BuildContext context) =>
                        <PopupMenuEntry<String>>[
                          const PopupMenuItem<String>(
                            value: 'edit',
                            child: Text('تعديل'),
                          ),
                          if (onMakeDefault != null)
                            const PopupMenuItem<String>(
                              value: 'default',
                              child: Text('اجعله الافتراضي'),
                            ),
                          const PopupMenuItem<String>(
                            value: 'remove',
                            child: Text('حذف'),
                          ),
                        ],
                  ),
                ],
              ),
              const SizedBox(height: Space.sm),
              Text(
                address.summary,
                style: text.bodySmall?.copyWith(
                  color: colors.textSecondary,
                  height: 1.6,
                ),
              ),
              const SizedBox(height: Space.xs),
              Directionality(
                textDirection: TextDirection.ltr,
                child: Align(
                  alignment: AlignmentDirectional.centerStart,
                  child: Text(
                    address.recipientPhone,
                    style: text.bodySmall?.copyWith(color: colors.textTertiary),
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
