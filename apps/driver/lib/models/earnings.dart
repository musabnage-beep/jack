import '../core/api/api_exception.dart';
import 'json.dart';

/// The three windows a driver's home screen asks about.
///
/// The names are the server's, and the boundaries are the server's too. This app
/// deliberately holds no arithmetic for "when did this week start": the branch's
/// week begins on a Saturday at midnight in Riyadh, and a handset left on
/// another country's clock would compute a different Saturday and show a driver
/// a total they could not reconcile with the one the branch is reading.
enum EarningsPeriod {
  today('today', 'اليوم'),
  week('week', 'هذا الأسبوع'),
  month('month', 'هذا الشهر');

  const EarningsPeriod(this.wire, this.label);

  final String wire;
  final String label;

  static EarningsPeriod fromWire(String wire) => switch (wire) {
    'today' => EarningsPeriod.today,
    'week' => EarningsPeriod.week,
    'month' => EarningsPeriod.month,
    _ => throw ApiException.malformed('Unknown earnings period "$wire"'),
  };
}

/// What the business pays for one delivery, as configured today.
///
/// Carried to the app so the screen can explain the total instead of merely
/// asserting it. Neither figure is hardcoded anywhere in this app, and neither
/// is multiplied by anything here - the pay was computed and stored on the
/// server at each handover, at whatever rate was in force then. This pair
/// describes the *current* arrangement, which is a different claim.
class DriverCompensation {
  const DriverCompensation({
    required this.perDeliveryFee,
    required this.deliveryFeeShareBasisPoints,
  });

  factory DriverCompensation.fromJson(Map<String, Object?> json) =>
      DriverCompensation(
        perDeliveryFee: json.integer('perDeliveryFee'),
        deliveryFeeShareBasisPoints: json.integer(
          'deliveryFeeShareBasisPoints',
        ),
      );

  /// Halalas paid per delivery regardless of the order.
  final int perDeliveryFee;

  /// The driver's cut of the delivery fee, in hundredths of a percent.
  final int deliveryFeeShareBasisPoints;

  /// `5000` -> `50`. For display beside the flat fee, nothing else.
  int get sharePercent => deliveryFeeShareBasisPoints ~/ 100;
}

/// One period's work and money.
///
/// Mirrors `EarningsWindowDto`. The figures are not addends of one another and
/// this app must never sum them:
///
///  * [earnings] is the driver's own money - what the business owes them.
///  * [deliveryFees] is what the store charged customers. Context, usually
///    larger, and not what anybody is paid.
///  * [orderValue] is what the goods were worth. Nothing to do with pay.
///  * [cashCollected] is notes taken at doors. A *debt*, not income.
class EarningsWindow {
  const EarningsWindow({
    required this.period,
    required this.from,
    required this.to,
    required this.deliveredOrders,
    required this.earnings,
    required this.deliveryFees,
    required this.orderValue,
    required this.cashCollected,
    required this.cashOutstanding,
  });

  factory EarningsWindow.fromJson(Map<String, Object?> json) => EarningsWindow(
    period: EarningsPeriod.fromWire(json.str('period')),
    from: json.dateTime('from'),
    to: json.dateTime('to'),
    deliveredOrders: json.integer('deliveredOrders'),
    earnings: json.integer('earnings'),
    deliveryFees: json.integer('deliveryFees'),
    orderValue: json.integer('orderValue'),
    cashCollected: json.integer('cashCollected'),
    cashOutstanding: json.integer('cashOutstanding'),
  );

  final EarningsPeriod period;

  /// Half-open: [from] inclusive, [to] exclusive. Both are Riyadh midnights.
  final DateTime from;
  final DateTime to;

  final int deliveredOrders;
  final int earnings;
  final int deliveryFees;
  final int orderValue;
  final int cashCollected;

  /// The part of [cashCollected] no till has counted in yet.
  final int cashOutstanding;
}

/// A driver's own money, as the المستحقات tab asks for it.
///
/// All three windows arrive in one response. Three requests would let them
/// disagree across a midnight, and a screen showing a "today" that is larger
/// than its own "this week" is a screen nobody trusts again.
///
/// [cashInHand] is not one of the windows and must not be read as though it
/// were. It is every unsettled collection this driver holds whenever it was
/// taken, which is the figure they owe the branch tonight. A driver who forgot
/// to settle last Thursday still has that money; a month-bounded total would
/// quietly forgive it at the turn of the month.
class DriverEarningsSummary {
  const DriverEarningsSummary({
    required this.windows,
    required this.cashInHand,
    required this.unsettledCollections,
    required this.compensation,
  });

  factory DriverEarningsSummary.fromJson(Map<String, Object?> json) =>
      DriverEarningsSummary(
        windows: json.list('windows', EarningsWindow.fromJson),
        cashInHand: json.integer('cashInHand'),
        unsettledCollections: json.integer('unsettledCollections'),
        compensation: DriverCompensation.fromJson(json.obj('compensation')),
      );

  final List<EarningsWindow> windows;

  /// Halalas of branch money in this driver's hands, right now.
  final int cashInHand;

  /// How many separate orders that cash came from.
  final int unsettledCollections;

  final DriverCompensation compensation;

  /// The window for [period], or null if the server did not send one.
  ///
  /// Null rather than a zeroed window, because "we were not told" and "you
  /// earned nothing" look identical on screen and only one of them is worth
  /// showing a driver a retry button for.
  EarningsWindow? window(EarningsPeriod period) {
    for (final EarningsWindow window in windows) {
      if (window.period == period) return window;
    }
    return null;
  }
}
