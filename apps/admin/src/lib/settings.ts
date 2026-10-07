import type { SettingRecord } from './queries';

/**
 * How a stored setting is presented and typed back.
 *
 * The editor is derived from the value that is already in the database, not from
 * a table of keys kept in the dashboard. A settings row is JSON, and the one
 * thing that must survive a round trip through a text box is its *type*: a VAT
 * rate that comes back as the string "1500" is a different value to the number
 * 1500, and the money engine reads it with `typeof`. Deriving the shape from
 * what is stored means the type can only ever be preserved, never invented.
 *
 * The Arabic labels below are a courtesy for the settings that exist today. A
 * key that is not listed still renders - under its own dotted name - because the
 * seed is free to add rows and a screen that hid them would be lying about what
 * the store is configured with.
 */

export type SettingKind = 'boolean' | 'number' | 'text' | 'list' | 'json';

export function settingKind(value: unknown): SettingKind {
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'string') return 'text';
  if (Array.isArray(value)) return 'list';
  return 'json';
}

const LABELS: Record<string, string> = {
  'vat.basis_points': 'نسبة ضريبة القيمة المضافة',
  'vat.prices_include_vat': 'الأسعار شاملة للضريبة',
  'currency.code': 'رمز العملة',
  'orders.cancellation_window_minutes': 'مهلة إلغاء الطلب',
  'support.phone': 'هاتف الدعم',
  'support.email': 'بريد الدعم',
  'payments.enabled_methods': 'طرق الدفع المتاحة',
  'catalog.low_stock_alert_enabled': 'تنبيه نفاد المخزون',
};

export function settingLabel(key: string): string {
  return LABELS[key] ?? key;
}

/**
 * The one setting whose units are not obvious from its own value.
 *
 * The API rejects a rate under 100 basis points as "a percentage typed into a
 * basis-point field". Saying so before the request is made is cheaper than
 * finding out afterwards, so the box carries its own reading of what was typed.
 */
export function settingHint(record: SettingRecord): string | null {
  if (record.key === 'vat.basis_points' && typeof record.value === 'number') {
    return `بالنقاط الأساسية: ١٥٠٠ تعني ١٥٪. القيمة الحالية ${String(record.value / 100)}٪.`;
  }
  const kind = settingKind(record.value);
  if (kind === 'list') return 'قيمة في كل سطر، بالترتيب الذي تُعرض به.';
  if (kind === 'json') return 'قيمة JSON. تُرسل كما هي.';
  return null;
}

const GROUPS: Record<string, string> = {
  vat: 'الضريبة',
  currency: 'العملة',
  orders: 'الطلبات',
  payments: 'الدفع',
  catalog: 'الكتالوج',
  support: 'الدعم',
};

/**
 * The dotted prefix a key already carries, used as its heading.
 *
 * Grouping is read off the key rather than kept in a list here, so a setting the
 * seed adds tomorrow files itself under the right heading - or, failing that,
 * under its own prefix, which is still a truthful heading - instead of falling
 * off the bottom of the screen.
 */
export function settingGroup(key: string): { id: string; label: string } {
  const id = key.split('.')[0] ?? key;
  return { id, label: GROUPS[id] ?? id };
}

/** The stored value as the text box should first show it. */
export function settingText(value: unknown): string {
  switch (settingKind(value)) {
    case 'boolean':
      return value === true ? 'true' : 'false';
    case 'number':
      return String(value);
    case 'text':
      return value as string;
    case 'list':
      return (value as unknown[]).map((entry) => String(entry)).join('\n');
    case 'json':
      return JSON.stringify(value, null, 2);
  }
}
