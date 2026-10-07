import { money, type Tone } from '@jack/web-kit';
import type { CouponDto } from '@jack/contracts';

/**
 * Reading a coupon back out of the units it is stored in.
 *
 * A percentage is kept in basis points and a fixed discount in halalas, so
 * neither renders as itself. Both the list and the detail screen need the same
 * sentence, and a coupon that read "15%" on one and "1500" on the other would be
 * a support call.
 */
export function discountLabel(coupon: CouponDto): string {
  return coupon.discountType === 'percentage'
    ? `${coupon.discountValue / 100}%`
    : money(coupon.discountValue);
}

export type CouponState = { label: string; tone: Tone };

/**
 * Why a coupon is or is not working, right now.
 *
 * This is a reading aid, not the rule. The API re-checks the window, the counter
 * and the branch when a customer actually applies the code, and its answer is
 * the one that counts; the point here is that "مفعّل" alone does not tell an
 * admin whether the code works, and an expired-but-active coupon looking
 * identical to a live one is how a campaign quietly stops converting.
 */
export function couponState(coupon: CouponDto, now = Date.now()): CouponState {
  if (!coupon.isActive) return { label: 'موقوف', tone: 'neutral' };
  if (coupon.usageLimit !== null && coupon.currentUsage >= coupon.usageLimit) {
    return { label: 'استُنفد', tone: 'neutral' };
  }
  if (now < new Date(coupon.startsAt).getTime()) return { label: 'لم يبدأ', tone: 'info' };
  if (now > new Date(coupon.endsAt).getTime()) return { label: 'منتهي', tone: 'warning' };
  return { label: 'ساري', tone: 'success' };
}
