import type { ReactNode } from 'react';

/**
 * The icon set.
 *
 * One family, one 24x24 grid, one 1.5px stroke, all currentColor. Mixing icon
 * families is the fastest way to make a considered interface look assembled from
 * spare parts, and emoji are not icons: they render differently on every OS and
 * are read aloud as words by a screen reader.
 *
 * Every icon is decorative here - each one sits beside its own text label - so
 * they are hidden from assistive technology rather than announced twice.
 */

type IconProps = { className?: string };

function Svg({ children, className }: { children: ReactNode; className?: string }): ReactNode {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className ?? 'h-5 w-5'}
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export function IconDashboard({ className }: IconProps): ReactNode {
  return (
    <Svg className={className}>
      <path d="M4 13h6V4H4zM14 20h6v-9h-6zM4 20h6v-3H4zM14 8h6V4h-6z" />
    </Svg>
  );
}

export function IconOrders({ className }: IconProps): ReactNode {
  return (
    <Svg className={className}>
      <path d="M8 4h8l2 4v11a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V8z" />
      <path d="M6 8h12M9.5 12h5" />
    </Svg>
  );
}

export function IconProducts({ className }: IconProps): ReactNode {
  return (
    <Svg className={className}>
      <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z" />
      <path d="M4 7.5 12 12l8-4.5M12 12v9" />
    </Svg>
  );
}

export function IconInventory({ className }: IconProps): ReactNode {
  return (
    <Svg className={className}>
      <path d="M4 8h16v12H4zM4 8l2-4h12l2 4" />
      <path d="M10 12h4" />
    </Svg>
  );
}

export function IconReports({ className }: IconProps): ReactNode {
  return (
    <Svg className={className}>
      <path d="M4 20V4M4 20h16" />
      <path d="M8 16v-5M12.5 16V7M17 16v-3" />
    </Svg>
  );
}

/** Notes, not a currency glyph: the riyal sign would read as a price, not a till. */
export function IconCash({ className }: IconProps): ReactNode {
  return (
    <Svg className={className}>
      <rect x={2.5} y={6} width={19} height={12} rx={2} />
      <circle cx={12} cy={12} r={2.5} />
      <path d="M6 12h.01M18 12h.01" />
    </Svg>
  );
}

export function IconUsers({ className }: IconProps): ReactNode {
  return (
    <Svg className={className}>
      <circle cx={12} cy={8} r={3.5} />
      <path d="M5 20a7 7 0 0 1 14 0" />
    </Svg>
  );
}

export function IconStaff({ className }: IconProps): ReactNode {
  return (
    <Svg className={className}>
      <circle cx={9} cy={8} r={3} />
      <path d="M3 19a6 6 0 0 1 12 0" />
      <path d="M16 6.5a3 3 0 0 1 0 5.5M17 15.5a5 5 0 0 1 4 3.5" />
    </Svg>
  );
}

export function IconBranches({ className }: IconProps): ReactNode {
  return (
    <Svg className={className}>
      <path d="M4 20V9l8-5 8 5v11z" />
      <path d="M10 20v-6h4v6" />
    </Svg>
  );
}

export function IconCategories({ className }: IconProps): ReactNode {
  return (
    <Svg className={className}>
      <path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" />
    </Svg>
  );
}

export function IconCoupons({ className }: IconProps): ReactNode {
  return (
    <Svg className={className}>
      <path d="M3 8V6a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v2a2 2 0 0 0 0 8v2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-2a2 2 0 0 0 0-8z" />
      <path d="M14 9.5 10 15" />
    </Svg>
  );
}

/** A delivery van, not a person: this names the vehicle at the door, not an account. */
export function IconCouriers({ className }: IconProps): ReactNode {
  return (
    <Svg className={className}>
      <path d="M3 7a1 1 0 0 1 1-1h9v10H4a1 1 0 0 1-1-1zM13 10h4l3 3v3h-7z" />
      <circle cx={7.5} cy={17.5} r={1.5} />
      <circle cx={16.5} cy={17.5} r={1.5} />
    </Svg>
  );
}

export function IconSettings({ className }: IconProps): ReactNode {
  return (
    <Svg className={className}>
      <circle cx={12} cy={12} r={3} />
      <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4" />
    </Svg>
  );
}

export function IconSignOut({ className }: IconProps): ReactNode {
  return (
    <Svg className={className}>
      <path d="M14 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4" />
      <path d="M10 8 6 12l4 4M6 12h9" />
    </Svg>
  );
}

export function IconSearch({ className }: IconProps): ReactNode {
  return (
    <Svg className={className}>
      <circle cx={11} cy={11} r={6} />
      <path d="m20 20-3.6-3.6" />
    </Svg>
  );
}

export function IconAlert({ className }: IconProps): ReactNode {
  return (
    <Svg className={className}>
      <path d="M12 4 3 20h18z" />
      <path d="M12 10v4M12 17.5v.5" />
    </Svg>
  );
}
