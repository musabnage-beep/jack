import 'json.dart';

/// Mirrors `DELIVERY_ISSUE_TYPES` and its Arabic labels.
///
/// A closed list rather than a free-text box, because a branch cannot filter,
/// count or act on three hundred sentences, and the question a supervisor asks
/// at the end of a week - which addresses keep failing - needs a column. The
/// note carries the particulars.
///
/// [other] is last and is not a dumping ground. It is the honest answer when
/// none of the six fit, which is exactly why it is the one type that demands a
/// note: a bare "مشكلة أخرى" tells a dispatcher nothing at all.
enum DeliveryIssueType {
  customerUnreachable('customer_unreachable', 'العميل لا يرد'),
  wrongAddress('wrong_address', 'العنوان غير صحيح'),
  customerPostponed('customer_postponed', 'العميل طلب التأجيل'),
  storeDelayed('store_delayed', 'المتجر متأخر'),
  deliveryAttemptFailed('delivery_attempt_failed', 'تعذر التسليم'),
  orderProblem('order_problem', 'مشكلة في الطلب'),
  other('other', 'مشكلة أخرى');

  const DeliveryIssueType(this.wire, this.label);

  final String wire;
  final String label;

  static DeliveryIssueType parse(String value) => values.firstWhere(
    (DeliveryIssueType type) => type.wire == value,
    orElse: () => DeliveryIssueType.other,
  );

  /// True when the server will refuse the report without a note. Mirrors the
  /// `refine` on `reportDeliveryIssueSchema`, so the sheet can disable its own
  /// button rather than letting a driver discover the rule from a 422.
  bool get requiresNote => this == DeliveryIssueType.other;
}

/// Mirrors `DELIVERY_ISSUE_STATUSES`.
///
/// [acknowledged] is the one that earns its place. Without it a driver waiting
/// at a wrong address cannot tell "nobody has looked at this" from "someone is
/// on the phone to the customer right now", and the only thing they can do
/// about that ambiguity is report it again.
enum DeliveryIssueStatus {
  open('open', 'لم يُراجع'),
  acknowledged('acknowledged', 'قيد المعالجة'),
  resolved('resolved', 'مُغلق');

  const DeliveryIssueStatus(this.wire, this.label);

  final String wire;
  final String label;

  static DeliveryIssueStatus parse(String value) => values.firstWhere(
    (DeliveryIssueStatus status) => status.wire == value,
    orElse: () => DeliveryIssueStatus.open,
  );

  bool get isOpen => this != DeliveryIssueStatus.resolved;
}

/// One report, as the driver who filed it reads it back.
///
/// Note what the driver's copy is *for*: it is the record of having told
/// somebody, and of what they said back. It changes nothing about the order -
/// which still sits exactly where it was, in the status it was in - and that is
/// the whole design of the feature rather than a limitation of this class.
class DeliveryIssue {
  const DeliveryIssue({
    required this.id,
    required this.orderId,
    required this.orderNumber,
    required this.type,
    required this.note,
    required this.status,
    required this.handledByName,
    required this.resolution,
    required this.createdAt,
  });

  final String id;
  final String orderId;
  final String orderNumber;
  final DeliveryIssueType type;
  final String? note;
  final DeliveryIssueStatus status;

  /// The employee who answered, once somebody has. A name rather than an id:
  /// "رد عليك محمد" is a different message from "رد عليك الفرع", and the first
  /// one is why drivers keep filing reports.
  final String? handledByName;

  final String? resolution;
  final DateTime createdAt;

  factory DeliveryIssue.fromJson(Map<String, Object?> json) => DeliveryIssue(
    id: json.str('id'),
    orderId: json.str('orderId'),
    orderNumber: json.str('orderNumber'),
    type: DeliveryIssueType.parse(json.str('type')),
    note: json.strOrNull('note'),
    status: DeliveryIssueStatus.parse(json.str('status')),
    handledByName: json.strOrNull('handledByName'),
    resolution: json.strOrNull('resolution'),
    createdAt: json.dateTime('createdAt'),
  );
}
