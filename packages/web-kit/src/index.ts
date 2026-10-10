/**
 * Everything both dashboards share that is safe in a browser bundle.
 *
 * The visual primitives live here so the two Next apps cannot drift apart:
 * the brief fixes one visual identity for the product, and a button that is
 * purple in one dashboard and lavender in the other is a bug in the brand
 * before it is a bug in the code.
 *
 * Anything that touches a token or an environment variable is in
 * `@jack/web-kit/server` instead, so importing the wrong thing is a build
 * error rather than a leak.
 */

export { cn } from './ui/cn';
export { Badge } from './ui/badge';
export { Button } from './ui/button';
export { Card, CardHeader } from './ui/card';
export { CashReport } from './ui/cash-report';
export { CollectionList } from './ui/collection-list';
export { DeliveryIssues } from './ui/delivery-issues';
export { DeliveryMap } from './ui/delivery-map';
export { DeliveryProof } from './ui/delivery-proof';
export { DriverTracking } from './ui/driver-tracking';
export { SelectField, TextAreaField, TextField } from './ui/field';
export { FilterTabs } from './ui/filter-tabs';
export type { FilterTab } from './ui/filter-tabs';
export { FormFeedback, SubmitButton } from './ui/form-feedback';
export { LoginForm } from './ui/login-form';
export { MovementList } from './ui/movement-list';
export { NavLink } from './ui/nav-link';
export { OrderActions } from './ui/order-actions';
export { OrderRow } from './ui/order-row';
export { OrderStatsReport } from './ui/order-stats-report';
export { OrderTimeline } from './ui/order-timeline';
export { Pagination } from './ui/pagination';
export { SearchForm } from './ui/search-form';
export { SettlementList } from './ui/settlement-list';
export { Stat } from './ui/stat';
export { EmptyState, ErrorNotice, SkeletonRows } from './ui/states';

export * from './ui/icons';

export type { Tone } from './ui/badge';
export type { ButtonVariant } from './ui/button';

export {
  dateOnly,
  dateTime,
  integer,
  isoToRiyadhInput,
  minutesSince,
  money,
  relativeTime,
  riyadhDayStart,
  riyadhInputToIso,
  timeOnly,
} from './lib/format';

export * from './lib/labels';

export { REPORT_RANGES, asReportRange } from './lib/report-range';
export type { ReportRange } from './lib/report-range';

export { ApiError, toApiError } from './lib/api-error';
export type { ApiErrorKind } from './lib/api-error';

export { formText } from './lib/form-data';
export { emptyActionState, emptyLoginState } from './lib/action-state';
export type { ActionState, LoginState } from './lib/action-state';

export { rethrowAsNotFound } from './lib/not-found';

export { readTrackingFrame } from './lib/tracking-frame';
export type { TrackingFrame } from './lib/tracking-frame';

export {
  distanceLabel,
  etaLabel,
  ETA_UNAVAILABLE_LABELS,
  mapExtent,
  trackingView,
} from './lib/tracking-view';
export type { EtaView, TrackingView } from './lib/tracking-view';

export {
  decodeSession,
  encodeSession,
  isExpiring,
  REFRESH_SKEW_MS,
  sessionCookieOptions,
} from './lib/session-cookie';
export type { Session } from './lib/session-cookie';
