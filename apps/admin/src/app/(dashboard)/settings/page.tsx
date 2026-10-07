import type { ReactNode } from 'react';

import { Card, CardHeader, EmptyState } from '@jack/web-kit';
import { SettingForm } from '@/components/settings/setting-form';
import { fetchSettings } from '@/lib/queries';
import { settingGroup } from '@/lib/settings';
import { updateSetting } from './actions';
import type { SettingRecord } from '@/lib/queries';

/**
 * The values the running system reads, editable without a deployment.
 *
 * The VAT rate is why this screen exists: it is a legal figure that has changed
 * before and will change again, and a store that needed a release to charge the
 * right tax would charge the wrong one for as long as the release took.
 *
 * Rows are listed, not invented. The API refuses a key it does not already have
 * - an unknown key is a typo, and creating it would produce a value nothing
 * reads - so there is no "add setting" form here and there should not be one.
 *
 * "عام" marks a value the customer app can read without logging in. It is shown
 * because it is the difference between a support number and an internal flag,
 * and an admin editing the second should know nobody outside will see it.
 */
export default async function SettingsPage(): Promise<ReactNode> {
  const settings = await fetchSettings();

  if (settings.length === 0) {
    return (
      <div className="space-y-lg">
        <Header />
        <Card as="section">
          <EmptyState
            title="لا توجد إعدادات"
            description="قاعدة البيانات لم تُهيَّأ بعد. شغّل التهيئة أولاً."
          />
        </Card>
      </div>
    );
  }

  const groups = groupByPrefix(settings);

  return (
    <div className="space-y-lg">
      <Header />

      {groups.map((group) => (
        <Card as="section" key={group.id}>
          <CardHeader title={group.label} />
          <div className="divide-y divide-divider">
            {group.records.map((record) => (
              <SettingForm key={record.key} action={updateSetting} record={record} />
            ))}
          </div>
        </Card>
      ))}
    </div>
  );
}

function Header(): ReactNode {
  return (
    <header>
      <h1 className="text-xl font-bold text-text-primary">إعدادات النظام</h1>
      <p className="text-sm text-text-secondary">
        قيم يقرأها الخادم عند كل طلب. التغيير يسري فوراً على الطلبات الجديدة ولا يمسّ الطلبات
        السابقة.
      </p>
    </header>
  );
}

type Group = { id: string; label: string; records: SettingRecord[] };

/** The API already sorts by key, so grouping preserves that order within a card. */
function groupByPrefix(settings: SettingRecord[]): Group[] {
  const groups: Group[] = [];

  for (const record of settings) {
    const { id, label } = settingGroup(record.key);
    const existing = groups.find((group) => group.id === id);
    if (existing === undefined) {
      groups.push({ id, label, records: [record] });
    } else {
      existing.records.push(record);
    }
  }

  return groups;
}
