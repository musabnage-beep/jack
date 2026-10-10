import {
  ORDER_ACTIONS,
  transitionRequiresCourier,
  transitionRequiresReason,
} from '@jack/contracts';
import type {
  CodCollectionStatus,
  CourierDto,
  DeliveryIssueStatus,
  DiscountType,
  FulfillmentType,
  InventoryMovementReason,
  OrderAction,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  ProductUnit,
  UserRole,
  UserStatus,
} from '@jack/contracts';

/**
 * Arabic wording for every enum the dashboards show.
 *
 * Typed as complete records keyed by the union, so adding a status to
 * `@jack/contracts` breaks the build here instead of silently rendering a raw
 * `delivery_requested` to a member of staff.
 *
 * Shared by both dashboards deliberately. An order that reads "قيد التجهيز" to
 * the employee who set it and something else to the admin reviewing it is the
 * kind of discrepancy that costs an afternoon to trace back to two files.
 */

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending: 'بانتظار القبول',
  confirmed: 'مقبول',
  preparing: 'قيد التجهيز',
  ready: 'جاهز',
  delivery_requested: 'بانتظار مندوب',
  courier_assigned: 'بانتظار موافقة المندوب',
  driver_accepted: 'وافق المندوب',
  driver_at_store: 'المندوب في الفرع',
  picked_up: 'تم الاستلام',
  out_for_delivery: 'في الطريق',
  arrived: 'وصل المندوب',
  delivered: 'تم التسليم',
  cancelled: 'ملغي',
  delivery_failed: 'تعذر التسليم',
};

/**
 * The tone each status carries on screen.
 *
 * `pending` is deliberately a warning, not a neutral: an unaccepted order is the
 * one thing on this board that is costing the customer time right now.
 *
 * `courier_assigned` is the other warning, and for the same reason. An order a
 * driver has been offered but has not answered is waiting on somebody who may
 * be riding, or may have their phone in a pocket. Once they accept it is an
 * order in progress like any other, which is why `driver_accepted` is not.
 *
 * `driver_at_store` is the third, and it is the only one where the branch itself
 * is the thing holding the order up. A rider is standing at the counter; every
 * minute this stays on the board is a minute somebody is waiting on the packer.
 */
export const ORDER_STATUS_TONE: Record<
  OrderStatus,
  'neutral' | 'info' | 'success' | 'warning' | 'error'
> = {
  pending: 'warning',
  confirmed: 'info',
  preparing: 'info',
  ready: 'info',
  delivery_requested: 'info',
  courier_assigned: 'warning',
  driver_accepted: 'info',
  driver_at_store: 'warning',
  picked_up: 'info',
  out_for_delivery: 'info',
  arrived: 'info',
  delivered: 'success',
  cancelled: 'neutral',
  delivery_failed: 'error',
};

/** Verbs, because each of these is a button a person presses. */
export const ORDER_ACTION_LABELS: Record<OrderAction, string> = {
  accept: 'قبول الطلب',
  start_preparing: 'بدء التجهيز',
  mark_ready: 'تحديد كجاهز',
  request_store_delivery: 'طلب توصيل من المتجر',
  mark_courier_assigned: 'تعيين مندوب',
  reassign_courier: 'تغيير المندوب',
  // Listed because the record is exhaustive, not because the dashboard offers
  // them: the transition table gives all three to the driver alone, so the
  // buttons these name are in the Driver App. They still need words here, since
  // the order history renders the action that caused each status event.
  accept_assignment: 'قبول التعيين',
  decline_assignment: 'رفض التعيين',
  mark_at_store: 'وصل المندوب إلى الفرع',
  mark_picked_up: 'تم استلام الطلب',
  mark_out_for_delivery: 'خرج للتوصيل',
  mark_arrived: 'وصل إلى العميل',
  mark_delivered: 'تم التسليم',
  mark_delivery_failed: 'تعذر التسليم',
  retry_delivery: 'إعادة محاولة التوصيل',
  cancel: 'إلغاء الطلب',
};

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  pending: 'غير مدفوع',
  authorized: 'محجوز',
  paid: 'مدفوع',
  failed: 'فشل الدفع',
  refunded: 'مسترجع',
  partially_refunded: 'مسترجع جزئياً',
};

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  // mada runs on the card rail, so there is no separate entry for it.
  card: 'بطاقة',
  apple_pay: 'Apple Pay',
  stc_pay: 'STC Pay',
  wallet: 'المحفظة',
  cod: 'الدفع عند الاستلام',
};

/**
 * The life of one order of cash.
 *
 * `collected` deliberately does not read "مدفوع". The money exists and the
 * branch does not have it, which is a different sentence from the one
 * `PAYMENT_STATUS_LABELS` writes about the order - and the two sit side by side
 * on the collections list precisely so an employee can see that a delivered
 * order can be unpaid and that this is not a fault.
 */
export const COD_COLLECTION_STATUS_LABELS: Record<CodCollectionStatus, string> = {
  collected: 'بحوزة المندوب',
  settled: 'مُسوّى',
  voided: 'ملغي',
};

export const COD_COLLECTION_STATUS_TONE: Record<
  CodCollectionStatus,
  'warning' | 'success' | 'neutral'
> = {
  // A warning, not a neutral: this is the branch's money in somebody's pocket.
  collected: 'warning',
  settled: 'success',
  voided: 'neutral',
};

/**
 * The tone a driver's report carries on screen.
 *
 * No wording here, deliberately: `DELIVERY_ISSUE_STATUS_LABELS_AR` and
 * `DELIVERY_ISSUE_TYPE_LABELS_AR` live in `@jack/contracts` because the driver
 * app prints the same seven sentences, and a report that reads "العميل لا يرد"
 * to the driver and something else to the dispatcher they are on the phone to
 * is the one discrepancy this feature cannot afford.
 *
 * `open` is a warning because an unread report is a driver standing still.
 * `acknowledged` is info and not warning: somebody has it, and a board that
 * keeps shouting about work already in hand teaches an employee to stop looking.
 * Nothing here is an error - a driver who reported a problem did the right
 * thing, and a red row would read as a reprimand for having said so.
 */
export const DELIVERY_ISSUE_STATUS_TONE: Record<
  DeliveryIssueStatus,
  'neutral' | 'info' | 'success' | 'warning'
> = {
  open: 'warning',
  acknowledged: 'info',
  resolved: 'success',
};

export const MOVEMENT_REASON_LABELS: Record<InventoryMovementReason, string> = {
  order_placed: 'طلب جديد',
  order_cancelled: 'إلغاء طلب',
  restock: 'توريد',
  manual_adjustment: 'تعديل يدوي',
  damaged: 'تالف',
  expired: 'منتهي الصلاحية',
  stock_take: 'جرد',
};

/** The reasons an employee may choose. The rest are written by the system itself. */
export const MANUAL_MOVEMENT_REASONS: readonly InventoryMovementReason[] = [
  'restock',
  'manual_adjustment',
  'damaged',
  'expired',
  'stock_take',
];

export const PRODUCT_UNIT_LABELS: Record<ProductUnit, string> = {
  piece: 'حبة',
  kg: 'كجم',
  gram: 'جرام',
  litre: 'لتر',
  ml: 'مل',
  pack: 'عبوة',
  box: 'صندوق',
};

/**
 * Actions that destroy work or disappoint a customer, and so are shown in red.
 *
 * Purely a matter of tone. What a form must *collect* is decided by the two
 * lists below, which are read off the state machine rather than written here -
 * reassigning a courier needs a reason without being a red button.
 */
export const DESTRUCTIVE_ACTIONS: readonly OrderAction[] = ['cancel', 'mark_delivery_failed'];

/**
 * Derived from the shared transition table, not listed.
 *
 * A rule that gains `requiresCourier` or `requiresReason` starts asking for one
 * in both dashboards without this file changing, so the form can never collect
 * less than the API is about to demand.
 */
export const ACTION_REQUIRES_COURIER: readonly OrderAction[] =
  ORDER_ACTIONS.filter(transitionRequiresCourier);

export const ACTION_REQUIRES_REASON: readonly OrderAction[] =
  ORDER_ACTIONS.filter(transitionRequiresReason);

/* ------------------------- administration vocabulary ------------------------ */

export const USER_ROLE_LABELS: Record<UserRole, string> = {
  customer: 'عميل',
  employee: 'موظف',
  branch_manager: 'مدير فرع',
  admin: 'مشرف',
  driver: 'مندوب',
};

/** Only the admin is tinted: it is the role that carries unrestricted authority. */
export const USER_ROLE_TONE: Record<UserRole, 'neutral' | 'info'> = {
  customer: 'neutral',
  employee: 'neutral',
  branch_manager: 'info',
  admin: 'info',
  driver: 'neutral',
};

export const USER_STATUS_LABELS: Record<UserStatus, string> = {
  active: 'نشط',
  suspended: 'موقوف',
  deleted: 'محذوف',
};

export const USER_STATUS_TONE: Record<UserStatus, 'neutral' | 'success' | 'warning'> = {
  active: 'success',
  suspended: 'warning',
  deleted: 'neutral',
};

export const DISCOUNT_TYPE_LABELS: Record<DiscountType, string> = {
  percentage: 'نسبة مئوية',
  fixed: 'مبلغ ثابت',
};

/**
 * Keyed off `CourierDto` rather than a named union, because the contract keeps
 * the vehicle list inline. A courier is reference data - a name to record
 * against a delivery - and has no account, no app and no login.
 */
export const VEHICLE_TYPE_LABELS: Record<CourierDto['vehicleType'], string> = {
  motorcycle: 'دراجة نارية',
  car: 'سيارة',
  van: 'فان',
  other: 'أخرى',
};

export const FULFILLMENT_TYPE_LABELS: Record<FulfillmentType, string> = {
  delivery: 'توصيل',
  pickup: 'استلام من الفرع',
};
