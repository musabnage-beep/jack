import 'package:flutter/material.dart';

import '../models/enums.dart';
import '../theme/colors.dart';
import '../theme/tokens.dart';

/// One rung of the delivery, and whether the driver has reached it.
enum _Rung { done, current, pending }

/// The delivery, drawn as the rail a driver climbs.
///
/// Every row is a status this order can actually be in, derived from
/// [OrderStatus] rather than from a list typed out beside it - so a timeline
/// cannot drift from the states the server will send. It reports; it never
/// offers an action. The buttons live at the bottom of the screen where a thumb
/// already is.
///
/// Its value is answering "what did I already tell them?" without a driver
/// scrolling back through anything. A driver who cannot tell whether the branch
/// knows they collected the order will phone the branch to ask, which is the
/// call this widget exists to prevent.
class StatusTimeline extends StatelessWidget {
  const StatusTimeline(this.status, {super.key});

  final OrderStatus status;

  /// The happy path, in the order a driver walks it.
  ///
  /// `courier_assigned` is absent on purpose: it is a question, not a step, and
  /// the screen that asks it shows accept and decline rather than a rail.
  static const List<(OrderStatus, String)> _journey = <(OrderStatus, String)>[
    (OrderStatus.driverAccepted, 'تم قبول الطلب'),
    (OrderStatus.driverAtStore, 'وصلت للمتجر'),
    (OrderStatus.pickedUp, 'استلمت الطلب'),
    (OrderStatus.outForDelivery, 'في الطريق للعميل'),
    (OrderStatus.arrived, 'وصلت لموقع العميل'),
    (OrderStatus.delivered, 'تم التوصيل للعميل'),
  ];

  /// How far along `status` is, as an index into [_journey].
  ///
  /// A status off the happy path - `cancelled`, `delivery_failed`, or anything
  /// still at the branch - returns -1, and the rail draws as all-pending with
  /// the ending stated separately. Guessing a position for a cancelled order
  /// would draw ticks against steps that never happened.
  int get _reached {
    for (int i = _journey.length - 1; i >= 0; i--) {
      if (_journey[i].$1 == status) return i;
    }
    return -1;
  }

  @override
  Widget build(BuildContext context) {
    final int reached = _reached;
    final bool ended =
        status == OrderStatus.cancelled || status == OrderStatus.deliveryFailed;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: <Widget>[
        for (int i = 0; i < _journey.length; i++)
          _Step(
            label: _journey[i].$2,
            rung: i < reached
                ? _Rung.done
                : i == reached
                ? (status == OrderStatus.delivered ? _Rung.done : _Rung.current)
                : _Rung.pending,
            isFirst: i == 0,
            isLast: i == _journey.length - 1 && !ended,
          ),
        if (ended) _EndedStep(status: status),
      ],
    );
  }
}

class _Step extends StatelessWidget {
  const _Step({
    required this.label,
    required this.rung,
    required this.isFirst,
    required this.isLast,
  });

  final String label;
  final _Rung rung;
  final bool isFirst;
  final bool isLast;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    final Color mark = switch (rung) {
      _Rung.done => c.success,
      _Rung.current => c.primary,
      _Rung.pending => c.border,
    };

    return IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          _Rail(mark: mark, rung: rung, isFirst: isFirst, isLast: isLast),
          const SizedBox(width: Space.md),
          Expanded(
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: Space.sm),
              child: Text(
                label,
                style: rung == _Rung.pending
                    ? text.bodyMedium?.copyWith(color: c.textTertiary)
                    : text.bodyMedium?.copyWith(
                        color: c.textPrimary,
                        fontWeight: rung == _Rung.current
                            ? FontWeight.w700
                            : FontWeight.w400,
                      ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// The circle and the line above and below it.
class _Rail extends StatelessWidget {
  const _Rail({
    required this.mark,
    required this.rung,
    required this.isFirst,
    required this.isLast,
  });

  final Color mark;
  final _Rung rung;
  final bool isFirst;
  final bool isLast;

  static const double _width = 24;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;

    return SizedBox(
      width: _width,
      child: Column(
        children: <Widget>[
          Expanded(
            child: Container(
              width: 2,
              color: isFirst ? Colors.transparent : c.border,
            ),
          ),
          _Dot(mark: mark, rung: rung),
          Expanded(
            child: Container(
              width: 2,
              color: isLast ? Colors.transparent : c.border,
            ),
          ),
        ],
      ),
    );
  }
}

class _Dot extends StatelessWidget {
  const _Dot({required this.mark, required this.rung});

  final Color mark;
  final _Rung rung;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;

    return switch (rung) {
      // Filled, with a tick. Colour alone never carries the meaning: a driver
      // with the common red-green deficiency reads the shape.
      _Rung.done => Container(
        width: 22,
        height: 22,
        decoration: BoxDecoration(color: mark, shape: BoxShape.circle),
        child: Icon(Icons.check_rounded, size: 14, color: c.onSuccess),
      ),
      // A ring with a core, which is the one row that is neither finished nor
      // untouched.
      _Rung.current => Container(
        width: 22,
        height: 22,
        decoration: BoxDecoration(
          color: c.surface,
          shape: BoxShape.circle,
          border: Border.all(color: mark, width: 2.5),
        ),
        child: Center(
          child: Container(
            width: 8,
            height: 8,
            decoration: BoxDecoration(color: mark, shape: BoxShape.circle),
          ),
        ),
      ),
      _Rung.pending => Container(
        width: 22,
        height: 22,
        decoration: BoxDecoration(
          color: c.surface,
          shape: BoxShape.circle,
          border: Border.all(color: mark, width: 2),
        ),
      ),
    };
  }
}

/// How a delivery ended when it did not end at the customer's door.
class _EndedStep extends StatelessWidget {
  const _EndedStep({required this.status});

  final OrderStatus status;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;

    return Padding(
      padding: const EdgeInsets.only(top: Space.sm),
      child: Row(
        children: <Widget>[
          SizedBox(
            width: 24,
            child: Icon(Icons.cancel_rounded, size: 22, color: c.error),
          ),
          const SizedBox(width: Space.md),
          Expanded(
            child: Text(
              status.label,
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                color: c.error,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
        ],
      ),
    );
  }
}
