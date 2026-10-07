import Link from 'next/link';
import type { ReactNode } from 'react';

import { BranchForm } from '@/components/branches/branch-form';
import { createBranch } from '../actions';

/**
 * Its own route rather than a panel on the list, because a branch is a long
 * form - a full week of hours and every figure the store charges with - and
 * half of it should not sit above the roster an admin came to read.
 */
export default function NewBranchPage(): ReactNode {
  return (
    <div className="space-y-lg">
      <header className="space-y-xs">
        <Link href="/branches" className="text-sm font-semibold text-primary hover:underline">
          ← الفروع
        </Link>
        <h1 className="text-xl font-bold text-text-primary">فرع جديد</h1>
        <p className="text-sm text-text-secondary">
          يبدأ الفرع باستقبال الطلبات فور تفعيله وإضافة مخزون لمنتجاته.
        </p>
      </header>

      <BranchForm action={createBranch} />
    </div>
  );
}
