/**
 * Money engine.
 *
 * Every amount in this system is an **integer number of halalas** (1 SAR = 100 halalas).
 * Floats are never used for money: they are introduced only at the display boundary.
 * The API is the sole authority for these numbers; a client-supplied total is always
 * discarded and recomputed here.
 */

export const HALALAS_PER_SAR = 100;
export const CURRENCY = 'SAR';

export type Halalas = number;

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MoneyError';
  }
}

export function assertHalalas(value: number, label = 'amount'): asserts value is Halalas {
  if (!Number.isInteger(value)) {
    throw new MoneyError(`${label} must be an integer number of halalas, received ${value}`);
  }
  if (value < 0) {
    throw new MoneyError(`${label} must not be negative, received ${value}`);
  }
  if (!Number.isSafeInteger(value)) {
    throw new MoneyError(`${label} exceeds the safe integer range`);
  }
}

/** Parses a human-entered SAR value (e.g. "12.35") into halalas. */
export function sarToHalalas(sar: number | string): Halalas {
  const numeric = typeof sar === 'string' ? Number(sar) : sar;
  if (!Number.isFinite(numeric)) {
    throw new MoneyError(`Cannot convert "${String(sar)}" to halalas`);
  }
  // Round through a string to dodge binary float artefacts (e.g. 12.35 * 100 = 1234.999…).
  const rounded = Math.round(Number((numeric * HALALAS_PER_SAR).toFixed(4)));
  assertHalalas(rounded, 'converted amount');
  return rounded;
}

/** Formats halalas for display. Never feed the result back into a calculation. */
export function formatHalalas(
  halalas: Halalas,
  locale: 'ar' | 'en' = 'ar',
  options: { withCurrency?: boolean } = {},
): string {
  assertHalalas(halalas);
  const { withCurrency = true } = options;
  const value = halalas / HALALAS_PER_SAR;
  const formatter = new Intl.NumberFormat(locale === 'ar' ? 'ar-SA' : 'en-SA', {
    style: withCurrency ? 'currency' : 'decimal',
    currency: CURRENCY,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return formatter.format(value);
}

/** Banker-free half-up rounding, applied consistently to every derived amount. */
export function roundHalalas(value: number): Halalas {
  return Math.round(value);
}

export function multiplyByQuantity(unitPrice: Halalas, quantity: number): Halalas {
  assertHalalas(unitPrice, 'unitPrice');
  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new MoneyError(`quantity must be a positive integer, received ${quantity}`);
  }
  return unitPrice * quantity;
}

export function sum(amounts: readonly Halalas[]): Halalas {
  let total = 0;
  for (const amount of amounts) {
    assertHalalas(amount);
    total += amount;
  }
  assertHalalas(total, 'sum');
  return total;
}

/**
 * Applies a percentage discount expressed in basis points (1500 = 15.00%).
 * Basis points keep the percentage itself an integer, so no float enters the pipeline.
 */
export function percentageOf(amount: Halalas, basisPoints: number): Halalas {
  assertHalalas(amount);
  if (!Number.isInteger(basisPoints) || basisPoints < 0 || basisPoints > 10_000) {
    throw new MoneyError(`basisPoints must be an integer between 0 and 10000, got ${basisPoints}`);
  }
  return roundHalalas((amount * basisPoints) / 10_000);
}

/**
 * The inverse, for the one place a percentage is typed rather than computed:
 * an admin entering "12.5" means 1250 basis points.
 *
 * Rounded through a string for the same reason `sarToHalalas` is - `12.35 * 100`
 * is 1234.999… in binary floating point, and a coupon issued at 1234 basis
 * points would be a hundredth of a percent light on every order it touched.
 * The range is not checked here: what counts as a legal percentage belongs to
 * the schema that asked for one.
 */
export function percentToBasisPoints(percent: number | string): number {
  const numeric = typeof percent === 'string' ? Number(percent) : percent;
  if (!Number.isFinite(numeric)) {
    throw new MoneyError(`Cannot convert "${String(percent)}" to basis points`);
  }
  return Math.round(Number((numeric * 100).toFixed(4)));
}

export function clampDiscount(discount: Halalas, subtotal: Halalas): Halalas {
  assertHalalas(discount, 'discount');
  assertHalalas(subtotal, 'subtotal');
  return Math.min(discount, subtotal);
}

export type OrderTotalsInput = {
  /** Sum of (unit price x quantity) using the server-side price snapshot. */
  subtotal: Halalas;
  /** Already-validated coupon discount. Clamped to subtotal. */
  discount: Halalas;
  /** Branch delivery fee, or 0 for pickup / free-delivery threshold met. */
  deliveryFee: Halalas;
  /** VAT rate in basis points, read from settings (1500 = 15%). */
  vatBasisPoints: number;
  /**
   * Saudi retail prices are advertised VAT-inclusive. When true the subtotal already
   * contains VAT and the tax line is extracted rather than added.
   */
  pricesIncludeVat: boolean;
};

export type OrderTotals = {
  subtotal: Halalas;
  discount: Halalas;
  taxableAmount: Halalas;
  vatAmount: Halalas;
  deliveryFee: Halalas;
  total: Halalas;
  vatBasisPoints: number;
  pricesIncludeVat: boolean;
};

/**
 * The single place order money is computed. The checkout transaction, the quote
 * endpoint and the dashboards all call this, so a client can never see a total the
 * server would not have produced.
 */
export function computeOrderTotals(input: OrderTotalsInput): OrderTotals {
  const { subtotal, deliveryFee, vatBasisPoints, pricesIncludeVat } = input;

  assertHalalas(subtotal, 'subtotal');
  assertHalalas(deliveryFee, 'deliveryFee');
  if (!Number.isInteger(vatBasisPoints) || vatBasisPoints < 0 || vatBasisPoints > 10_000) {
    throw new MoneyError(`vatBasisPoints must be an integer 0..10000, got ${vatBasisPoints}`);
  }

  const discount = clampDiscount(input.discount, subtotal);
  const taxableAmount = subtotal - discount + deliveryFee;

  let vatAmount: Halalas;
  let total: Halalas;

  if (pricesIncludeVat) {
    // Extract the embedded tax: vat = gross * rate / (10000 + rate).
    vatAmount = roundHalalas((taxableAmount * vatBasisPoints) / (10_000 + vatBasisPoints));
    total = taxableAmount;
  } else {
    vatAmount = percentageOf(taxableAmount, vatBasisPoints);
    total = taxableAmount + vatAmount;
  }

  assertHalalas(vatAmount, 'vatAmount');
  assertHalalas(total, 'total');

  return {
    subtotal,
    discount,
    taxableAmount,
    vatAmount,
    deliveryFee,
    total,
    vatBasisPoints,
    pricesIncludeVat,
  };
}

/** Resolves the delivery fee for a branch, honouring the free-delivery threshold. */
export function resolveDeliveryFee(params: {
  fulfillmentType: 'delivery' | 'pickup';
  branchDeliveryFee: Halalas;
  freeDeliveryThreshold: Halalas | null;
  subtotalAfterDiscount: Halalas;
}): Halalas {
  if (params.fulfillmentType === 'pickup') return 0;

  assertHalalas(params.branchDeliveryFee, 'branchDeliveryFee');
  assertHalalas(params.subtotalAfterDiscount, 'subtotalAfterDiscount');

  const threshold = params.freeDeliveryThreshold;
  if (threshold !== null && threshold > 0 && params.subtotalAfterDiscount >= threshold) {
    return 0;
  }
  return params.branchDeliveryFee;
}
