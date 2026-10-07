import type {
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';

import { cn } from './cn';

/**
 * Form controls that always come with a real `<label>` and somewhere for the
 * server's complaint to land.
 *
 * The error is wired through `aria-describedby` and `aria-invalid`, so a screen
 * reader hears why a field was rejected rather than just that it was.
 */

const CONTROL =
  'block w-full min-h-[48px] rounded-md border bg-surface px-md text-base text-text-primary placeholder:text-text-tertiary disabled:bg-surface-muted disabled:text-text-disabled';

function frameClasses(hasError: boolean): string {
  return cn(CONTROL, hasError ? 'border-error' : 'border-border');
}

function Frame({
  id,
  label,
  error,
  hint,
  children,
}: {
  id: string;
  label: string;
  error?: string | undefined;
  hint?: string | undefined;
  children: ReactNode;
}): ReactNode {
  return (
    <div className="space-y-xs">
      <label htmlFor={id} className="block text-sm font-medium text-text-primary">
        {label}
      </label>
      {children}
      {hint !== undefined && error === undefined && (
        <p id={`${id}-hint`} className="text-xs text-text-secondary">
          {hint}
        </p>
      )}
      {error !== undefined && (
        <p id={`${id}-error`} className="text-xs font-medium text-error">
          {error}
        </p>
      )}
    </div>
  );
}

type Described = {
  id: string;
  label: string;
  error?: string | undefined;
  hint?: string | undefined;
};

function describedBy(props: Described): string | undefined {
  if (props.error !== undefined) return `${props.id}-error`;
  if (props.hint !== undefined) return `${props.id}-hint`;
  return undefined;
}

export function TextField({
  id,
  label,
  error,
  hint,
  ...rest
}: Described & InputHTMLAttributes<HTMLInputElement>): ReactNode {
  return (
    <Frame id={id} label={label} error={error} hint={hint}>
      <input
        id={id}
        name={rest.name ?? id}
        className={frameClasses(error !== undefined)}
        aria-invalid={error !== undefined}
        aria-describedby={describedBy({ id, label, error, hint })}
        {...rest}
      />
    </Frame>
  );
}

export function SelectField({
  id,
  label,
  error,
  hint,
  children,
  ...rest
}: Described & SelectHTMLAttributes<HTMLSelectElement>): ReactNode {
  return (
    <Frame id={id} label={label} error={error} hint={hint}>
      <select
        id={id}
        name={rest.name ?? id}
        className={frameClasses(error !== undefined)}
        aria-invalid={error !== undefined}
        aria-describedby={describedBy({ id, label, error, hint })}
        {...rest}
      >
        {children}
      </select>
    </Frame>
  );
}

export function TextAreaField({
  id,
  label,
  error,
  hint,
  ...rest
}: Described & TextareaHTMLAttributes<HTMLTextAreaElement>): ReactNode {
  return (
    <Frame id={id} label={label} error={error} hint={hint}>
      <textarea
        id={id}
        name={rest.name ?? id}
        className={cn(frameClasses(error !== undefined), 'py-md leading-normal')}
        aria-invalid={error !== undefined}
        aria-describedby={describedBy({ id, label, error, hint })}
        {...rest}
      />
    </Frame>
  );
}
