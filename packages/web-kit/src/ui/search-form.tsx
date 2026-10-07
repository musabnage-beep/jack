import type { ReactNode } from 'react';

import { IconSearch } from './icons';

/**
 * Search as a plain GET form.
 *
 * Submitting puts the term in the URL, which means the result is shareable, the
 * back button works, and the whole feature keeps working with JavaScript still
 * loading. Hidden inputs carry the other filters through so searching does not
 * silently drop the status the user had chosen.
 */
export function SearchForm({
  action,
  defaultValue,
  placeholder,
  hidden = {},
}: {
  action: string;
  defaultValue?: string;
  placeholder: string;
  hidden?: Record<string, string | undefined>;
}): ReactNode {
  return (
    <form action={action} className="flex gap-sm" role="search">
      {Object.entries(hidden).map(([key, value]) =>
        value === undefined || value.length === 0 ? null : (
          <input key={key} type="hidden" name={key} value={value} />
        ),
      )}

      <div className="relative flex-1">
        <span className="pointer-events-none absolute inset-y-0 right-md flex items-center text-text-tertiary">
          <IconSearch />
        </span>
        <input
          type="search"
          name="search"
          defaultValue={defaultValue}
          placeholder={placeholder}
          aria-label={placeholder}
          className="block h-[48px] w-full rounded-md border border-border bg-surface pe-4xl ps-md text-base text-text-primary placeholder:text-text-tertiary"
        />
      </div>

      <button
        type="submit"
        className="inline-flex min-h-[48px] items-center rounded-md border border-border bg-surface px-lg text-sm font-semibold text-text-primary hover:bg-surface-muted"
      >
        بحث
      </button>
    </form>
  );
}
