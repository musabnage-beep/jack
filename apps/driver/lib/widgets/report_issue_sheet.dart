import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../core/api/api_exception.dart';
import '../data/orders_repository.dart';
import '../models/delivery_issue.dart';
import '../theme/colors.dart';
import '../theme/tokens.dart';

/// الإبلاغ عن مشكلة.
///
/// Returns the report the server stored, or null if the driver backed out.
///
/// A bottom sheet rather than a dialogue because the list of seven is tall and
/// a driver is holding the phone one-handed. It is draggable and dismissible:
/// nothing here is urgent to the app, and a sheet that trapped somebody who
/// opened it by accident while walking up a stairwell would be the worse bug.
Future<DeliveryIssue?> showReportIssueSheet(
  BuildContext context, {
  required String orderId,
}) {
  return showModalBottomSheet<DeliveryIssue>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    shape: const RoundedRectangleBorder(borderRadius: Radii.sheetRadius),
    builder: (BuildContext context) => _ReportIssueSheet(orderId: orderId),
  );
}

/// Picking one of seven, saying a bit more, and sending it.
///
/// What this sheet does *not* say is as deliberate as what it does. There is no
/// wording anywhere in it suggesting the delivery is over, no "cancel the
/// order" option, and no warning that filing this will do anything to the
/// order - because it will not. The order stays exactly where it is and
/// somebody in the branch decides. The closing line says so out loud, because a
/// driver who believes a report ends the delivery will ride away from a
/// customer who is still expecting them.
class _ReportIssueSheet extends StatefulWidget {
  const _ReportIssueSheet({required this.orderId});

  final String orderId;

  @override
  State<_ReportIssueSheet> createState() => _ReportIssueSheetState();
}

class _ReportIssueSheetState extends State<_ReportIssueSheet> {
  final TextEditingController _note = TextEditingController();

  /// Nothing preselected. A sheet that opened with "العميل لا يرد" already
  /// chosen would collect that answer from every driver who tapped send
  /// without reading, and it is the one report a dispatcher acts on fastest.
  DeliveryIssueType? _type;

  bool _sending = false;
  ApiException? _error;

  /// True once the driver has tried to send without the note `other` needs, so
  /// the field turns red on their action rather than before they have done
  /// anything wrong.
  bool _noteTouched = false;

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  bool get _noteMissing {
    final DeliveryIssueType? type = _type;
    return type != null && type.requiresNote && _note.text.trim().length < 3;
  }

  Future<void> _send() async {
    final DeliveryIssueType? type = _type;
    if (type == null || _sending) return;

    if (_noteMissing) {
      setState(() => _noteTouched = true);
      return;
    }

    final OrdersRepository orders = context.read<OrdersRepository>();
    setState(() {
      _sending = true;
      _error = null;
    });

    try {
      final String note = _note.text.trim();
      final DeliveryIssue issue = await orders.reportIssue(
        widget.orderId,
        type: type,
        // Empty is not an empty note, it is no note. Sending `""` would store a
        // blank string the dashboard then renders as a note the driver wrote.
        note: note.isEmpty ? null : note,
      );
      if (mounted) Navigator.of(context).pop(issue);
    } on ApiException catch (error) {
      if (mounted) {
        setState(() {
          _sending = false;
          _error = error;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final DeliveryIssueType? selected = _type;
    final ApiException? error = _error;

    return Padding(
      // Lifts the sheet clear of the keyboard the note field raises.
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: SingleChildScrollView(
        child: Padding(
          padding: const EdgeInsets.all(kScreenPadding),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: <Widget>[
              Center(
                child: Container(
                  width: 40,
                  height: 4,
                  decoration: BoxDecoration(
                    color: c.border,
                    borderRadius: BorderRadius.circular(Radii.pill),
                  ),
                ),
              ),
              const SizedBox(height: Space.lg),
              Text('الإبلاغ عن مشكلة', style: text.titleLarge),
              const SizedBox(height: Space.xs),
              Text(
                'سيظهر هذا للفرع فوراً. لن يتغير الطلب ولن يُلغى - الفرع هو من '
                'يقرر الخطوة التالية.',
                style: text.bodySmall?.copyWith(color: c.textSecondary),
              ),
              const SizedBox(height: Space.lg),

              // Full-width rows rather than a wrap of chips. The person
              // choosing is one-handed, often gloved, and sometimes on a
              // motorbike seat; a 48dp row the width of the sheet is a target
              // they cannot miss, and mis-tapping "تعذر التسليم" instead of
              // "المتجر متأخر" puts the wrong sentence on a dispatch screen.
              for (final DeliveryIssueType type in DeliveryIssueType.values)
                _TypeRow(
                  type: type,
                  selected: type == selected,
                  onTap: _sending
                      ? null
                      : () => setState(() {
                          _type = type;
                          _noteTouched = false;
                        }),
                ),

              const SizedBox(height: Space.sm),
              TextField(
                controller: _note,
                enabled: !_sending,
                maxLines: 3,
                maxLength: 500,
                textInputAction: TextInputAction.newline,
                onChanged: (String _) {
                  if (_noteTouched) setState(() => _noteTouched = false);
                },
                decoration: InputDecoration(
                  labelText: selected != null && selected.requiresNote
                      ? 'وصف المشكلة'
                      : 'ملاحظة (اختياري)',
                  hintText: 'مثال: الشقة ٤ فاضية والجرس لا يعمل',
                  errorText: _noteTouched
                      ? 'اكتب وصفاً للمشكلة، ٣ أحرف على الأقل.'
                      : null,
                ),
              ),

              if (error != null) ...<Widget>[
                const SizedBox(height: Space.sm),
                Text(
                  error.message,
                  style: text.bodySmall?.copyWith(color: c.error),
                ),
              ],

              const SizedBox(height: Space.md),
              SizedBox(
                height: ControlHeight.lg,
                child: FilledButton(
                  // Disabled until a type is chosen, because a report with no
                  // type is a row nobody can filter, count or act on.
                  onPressed: (selected == null || _sending) ? null : _send,
                  child: _sending
                      ? const SizedBox(
                          width: 20,
                          height: 20,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Text('إرسال للفرع'),
                ),
              ),
              const SizedBox(height: Space.sm),
              TextButton(
                onPressed: _sending ? null : () => Navigator.of(context).pop(),
                child: const Text('إلغاء'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// One of the seven, as a row the width of the sheet.
class _TypeRow extends StatelessWidget {
  const _TypeRow({
    required this.type,
    required this.selected,
    required this.onTap,
  });

  final DeliveryIssueType type;
  final bool selected;

  /// Null while a report is in flight, which disables the row.
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;

    return Padding(
      padding: const EdgeInsets.only(bottom: kMinTouchGap),
      child: Material(
        color: selected ? c.primarySurface : c.surfaceMuted,
        borderRadius: Radii.fieldRadius,
        child: InkWell(
          onTap: onTap,
          borderRadius: Radii.fieldRadius,
          child: Container(
            constraints: const BoxConstraints(minHeight: kMinTouchTarget),
            padding: const EdgeInsets.symmetric(
              horizontal: Space.lg,
              vertical: Space.md,
            ),
            child: Row(
              children: <Widget>[
                Icon(
                  selected
                      ? Icons.radio_button_checked
                      : Icons.radio_button_unchecked,
                  size: 20,
                  color: selected ? c.onPrimarySurface : c.textTertiary,
                ),
                const SizedBox(width: Space.md),
                Expanded(
                  child: Text(
                    type.label,
                    style: Theme.of(context).textTheme.bodyLarge?.copyWith(
                      color: selected ? c.onPrimarySurface : c.textPrimary,
                      fontWeight: selected ? FontWeight.w600 : null,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
