/**
 * Catalog rules that both the API and the clients must agree on.
 *
 * These live here, as pure functions, so the price a customer sees, the price
 * the cart charges and the price the order records are all produced by the same
 * code. The API is still the only authority: clients use these to render, never
 * to decide.
 */

/** The minimum a branch row must expose for a price to be resolved. */
export type PriceInputs = {
  /** Branch override in halalas, or null to inherit the catalog price. */
  branchPrice: number | null;
  basePrice: number;
};

/** Resolves the price actually charged at a branch. */
export function effectivePrice(inputs: PriceInputs): number {
  return inputs.branchPrice ?? inputs.basePrice;
}

export type PurchasabilityInputs = {
  productIsActive: boolean;
  productDeletedAt: Date | string | null;
  /** Null when the branch does not stock the product at all. */
  branchProduct: { isAvailable: boolean; stockQuantity: number } | null;
};

/**
 * Whether a customer may add this product to a cart right now.
 *
 * Deliberately strict: anything unknown resolves to "no". A product the branch
 * has never stocked is not purchasable, not merely out of stock.
 */
export function isPurchasable(inputs: PurchasabilityInputs): boolean {
  if (!inputs.productIsActive || inputs.productDeletedAt !== null) return false;
  if (inputs.branchProduct === null) return false;
  return inputs.branchProduct.isAvailable && inputs.branchProduct.stockQuantity > 0;
}

/**
 * A "was" price is only shown when it is genuinely higher than what is being
 * charged, so a branch discount can never render as a fake markup.
 */
export function displayCompareAtPrice(compareAtPrice: number | null, price: number): number | null {
  if (compareAtPrice === null) return null;
  return compareAtPrice > price ? compareAtPrice : null;
}

/** Quantities must land on the product's sold-by step, e.g. 0.25 kg. */
export function isValidQuantityStep(quantity: number, stepQuantity: number): boolean {
  if (!Number.isInteger(quantity) || quantity <= 0) return false;
  if (stepQuantity <= 1) return true;
  return quantity % stepQuantity === 0;
}

/**
 * Great-circle distance in metres.
 *
 * Used to pick the nearest branch and to test delivery coverage. Straight-line
 * is deliberate: it is cheap, needs no third party, and always under-estimates
 * the driving distance, so it can never claim coverage the branch lacks.
 */
export function distanceMeters(
  from: { latitude: number; longitude: number },
  to: { latitude: number; longitude: number },
): number {
  const EARTH_RADIUS_M = 6_371_000;
  const toRad = (deg: number): number => (deg * Math.PI) / 180;

  const dLat = toRad(to.latitude - from.latitude);
  const dLon = toRad(to.longitude - from.longitude);
  const lat1 = toRad(from.latitude);
  const lat2 = toRad(to.latitude);

  const a = Math.sin(dLat / 2) ** 2 + Math.sin(dLon / 2) ** 2 * Math.cos(lat1) * Math.cos(lat2);

  return Math.round(2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(a)));
}

/**
 * Whether a branch is open at a given moment.
 *
 * `now` must already be expressed in Asia/Riyadh wall-clock terms; the caller
 * owns the timezone conversion so this stays pure and testable.
 */
export function isOpenAt(
  hours: readonly { dayOfWeek: number; opensAt: string; closesAt: string; isClosed: boolean }[],
  now: { dayOfWeek: number; minutes: number },
): boolean {
  const today = hours.find((entry) => entry.dayOfWeek === now.dayOfWeek);
  if (today === undefined || today.isClosed) return false;

  const opens = parseHhMm(today.opensAt);
  const closes = parseHhMm(today.closesAt);
  if (opens === null || closes === null) return false;

  // A closing time at or before the opening time means the shift runs past
  // midnight, e.g. 16:00-02:00.
  return closes > opens
    ? now.minutes >= opens && now.minutes < closes
    : now.minutes >= opens || now.minutes < closes;
}

function parseHhMm(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (match === null) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}
