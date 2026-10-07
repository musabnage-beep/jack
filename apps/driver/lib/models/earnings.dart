import 'json.dart';

/// What a driver has earned and what they are holding.
///
/// Mirrors `DriverEarningsDto` in `@jack/contracts`. The two money figures are
/// not the same kind of thing and this app must never add them up.
///
/// [deliveryFees] is money the store took for delivery on the orders this driver
/// completed - the basis for what they are paid. [codCollected] is cash in the
/// driver's pocket that belongs to the store, so it is a *debt*. Showing them
/// side by side is the only way a driver can reconcile at the end of a shift;
/// summing them would tell them they are owed money they in fact owe.
///
/// Every figure is aggregated in SQL over delivered orders only, so it does not
/// depend on how many pages of history the app happened to fetch.
class DriverEarnings {
  const DriverEarnings({
    required this.from,
    required this.to,
    required this.deliveredOrders,
    required this.deliveryFees,
    required this.codCollected,
    required this.orderValue,
  });

  factory DriverEarnings.fromJson(Map<String, Object?> json) => DriverEarnings(
    from: json.dateTimeOrNull('from'),
    to: json.dateTimeOrNull('to'),
    deliveredOrders: json.integer('deliveredOrders'),
    deliveryFees: json.integer('deliveryFees'),
    codCollected: json.integer('codCollected'),
    orderValue: json.integer('orderValue'),
  );

  final DateTime? from;
  final DateTime? to;
  final int deliveredOrders;

  /// Halalas earned in delivery fees.
  final int deliveryFees;

  /// Halalas of store money currently in the driver's hands.
  final int codCollected;

  /// Gross value of the orders carried. Context for the fees, not a payment.
  final int orderValue;
}
