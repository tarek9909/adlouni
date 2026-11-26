import { Checkbox as RCheckbox, Switch as RSwitch } from 'radix-ui';
import { Check, Search, X } from 'lucide-react';
import { createContext, forwardRef, useContext, useEffect, useId, useState, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { centsToInput, cx, parseMoney } from '../lib/format.ts';

/** Field gives its control an id so the label is always linked (screen readers, tap-to-focus). */
const FieldId = createContext<string | undefined>(undefined);
const useFieldId = (own?: string) => {
  const ctx = useContext(FieldId);
  return own ?? ctx;
};

export const inputClass =
  'w-full h-10 rounded-sm border border-line-strong bg-card px-3 text-sm placeholder:text-ink-3 focus:border-ink focus:outline-none focus-visible:outline-none disabled:bg-muted disabled:text-ink-3 aria-[invalid=true]:border-danger';

export function Field({
  label,
  hint,
  error,
  children,
  className,
  htmlFor,
  optional,
}: {
  label?: ReactNode;
  hint?: ReactNode;
  error?: string | null;
  children: ReactNode;
  className?: string;
  htmlFor?: string;
  optional?: boolean;
}) {
  const auto = useId();
  const id = htmlFor ?? auto;
  return (
    <FieldId.Provider value={id}>
    <div className={cx('flex min-w-0 flex-col gap-1.5', className)}>
      {label && (
        <label htmlFor={id} className="text-[13px] font-medium text-ink">
          {label}
          {optional && <span className="ml-1 font-normal text-ink-3">(optional)</span>}
        </label>
      )}
      {children}
      {error ? (
        <p className="text-[12px] text-danger" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="text-[12px] text-ink-3">{hint}</p>
      ) : null}
    </div>
    </FieldId.Provider>
  );
}

type InputProps = InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean };

export const TextInput = forwardRef<HTMLInputElement, InputProps>(function TextInput({ className, invalid, id, ...rest }, ref) {
  return <input ref={ref} id={useFieldId(id)} className={cx(inputClass, className)} aria-invalid={invalid || undefined} {...rest} />;
});

/** Labeled text field in one line: <TextField label="Name" value onChange error /> */
export function TextField({ label, hint, error, optional, className, ...rest }: InputProps & { label: ReactNode; hint?: ReactNode; error?: string | null; optional?: boolean }) {
  const id = useId();
  return (
    <Field label={label} hint={hint} error={error} htmlFor={id} optional={optional} className={className}>
      <TextInput id={id} invalid={!!error} {...rest} />
    </Field>
  );
}

export const TextArea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }>(function TextArea({ className, invalid, id, ...rest }, ref) {
  return <textarea ref={ref} id={useFieldId(id)} className={cx(inputClass, 'h-auto min-h-24 py-2 leading-relaxed', className)} aria-invalid={invalid || undefined} {...rest} />;
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }>(function Select({ className, invalid, children, id, ...rest }, ref) {
  const fid = useFieldId(id);
  return (
    <select
      ref={ref}
      id={fid}
      className={cx(
        inputClass,
        'appearance-none bg-[url("data:image/svg+xml;utf8,<svg xmlns=%27http://www.w3.org/2000/svg%27 width=%2712%27 height=%2712%27 viewBox=%270 0 24 24%27 fill=%27none%27 stroke=%27%2347464b%27 stroke-width=%272.5%27><path d=%27m6 9 6 6 6-6%27/></svg>")] bg-[length:12px] bg-[right_12px_center] bg-no-repeat pr-8',
        className,
      )}
      aria-invalid={invalid || undefined}
      {...rest}
    >
      {children}
    </select>
  );
});

/** Dollars on screen, cents in and out. Keeps the typed text while editing. */
export function MoneyInput({ value, onChange, invalid, className, ...rest }: Omit<InputProps, 'value' | 'onChange'> & { value: number | null | undefined; onChange: (cents: number | null) => void }) {
  const [text, setText] = useState(centsToInput(value));
  useEffect(() => {
    if (parseMoney(text) !== (value ?? null)) setText(centsToInput(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const bad = text !== '' && parseMoney(text) === null;
  const fid = useFieldId(rest.id);
  return (
    <div className={cx('relative', className)}>
      <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3">$</span>
      <input
        id={fid}
        inputMode="decimal"
        className={cx(inputClass, 'pl-6 tabular')}
        value={text}
        aria-invalid={invalid || bad || undefined}
        onChange={(e) => {
          setText(e.target.value);
          const c = parseMoney(e.target.value);
          if (c !== null || e.target.value === '') onChange(c);
        }}
        onBlur={() => setText(centsToInput(parseMoney(text)))}
        {...rest}
      />
    </div>
  );
}

export function NumberInput({ value, onChange, min, max, className, ...rest }: Omit<InputProps, 'value' | 'onChange' | 'min' | 'max'> & { value: number | null | undefined; onChange: (n: number | null) => void; min?: number; max?: number }) {
  return (
    <TextInput
      inputMode="numeric"
      className={cx('tabular', className)}
      value={value ?? ''}
      onChange={(e) => {
        const raw = e.target.value.replace(/[^\d-]/g, '');
        if (raw === '' || raw === '-') return onChange(null);
        let n = Number.parseInt(raw, 10);
        if (Number.isNaN(n)) return;
        if (max !== undefined) n = Math.min(n, max);
        if (min !== undefined && n < min) n = min;
        onChange(n);
      }}
      {...rest}
    />
  );
}

export function Switch({ checked, onChange, label, description, disabled, id, ariaLabel }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; description?: ReactNode; disabled?: boolean; ariaLabel?: string; id?: string }) {
  const auto = useId();
  const sid = id ?? auto;
  return (
    <div className="flex items-start gap-3">
      <RSwitch.Root
        id={sid}
        aria-label={ariaLabel}
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
        className="relative mt-0.5 inline-flex h-6 w-10 shrink-0 items-center rounded-full bg-line-strong transition-colors data-[state=checked]:bg-primary disabled:opacity-50"
      >
        <RSwitch.Thumb className="block size-5 translate-x-0.5 rounded-full bg-white shadow transition-transform data-[state=checked]:translate-x-[18px]" />
      </RSwitch.Root>
      {(label || description) && (
        <label htmlFor={sid} className="flex flex-col gap-0.5">
          {label && <span className="text-sm font-medium">{label}</span>}
          {description && <span className="text-[12px] text-ink-3">{description}</span>}
        </label>
      )}
    </div>
  );
}

export function Checkbox({ checked, onChange, label, disabled, ariaLabel }: { checked: boolean | 'indeterminate'; onChange: (v: boolean) => void; label?: ReactNode; disabled?: boolean; ariaLabel?: string }) {
  const id = useId();
  return (
    <span className="inline-flex items-center gap-2">
      <RCheckbox.Root
        id={id}
        checked={checked}
        onCheckedChange={(v) => onChange(v === true)}
        disabled={disabled}
        aria-label={ariaLabel}
        className="flex size-[18px] shrink-0 items-center justify-center rounded-xs border border-line-strong bg-card data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary disabled:opacity-50"
        onClick={(e) => e.stopPropagation()}
      >
        <RCheckbox.Indicator className="text-white">
          {checked === 'indeterminate' ? <span className="block h-0.5 w-2.5 bg-white" /> : <Check className="size-3.5" strokeWidth={3} />}
        </RCheckbox.Indicator>
      </RCheckbox.Root>
      {label && (
        <label htmlFor={id} className="text-sm">
          {label}
        </label>
      )}
    </span>
  );
}

/** Search box that reports its value 300 ms after typing stops. */
export function SearchInput({ value, onChange, placeholder = 'Search', className }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  useEffect(() => {
    if (text === value) return;
    const t = setTimeout(() => onChange(text.trim()), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  return (
    <div className={cx('relative', className)}>
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" />
      <input type="search" className={cx(inputClass, 'pr-8 pl-9 [&::-webkit-search-cancel-button]:hidden')} placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value)} aria-label={placeholder} />
      {text && (
        <button type="button" aria-label="Clear search" className="absolute top-1/2 right-2 -translate-y-1/2 rounded-sm p-1 text-ink-3 hover:text-ink" onClick={() => { setText(''); onChange(''); }}>
          <X className="size-4" />
        </button>
      )}
    </div>
  );
}

/** Segmented control for 2–5 options */
export function Segmented<T extends string>({ value, onChange, options, ariaLabel }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[]; ariaLabel?: string }) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className="inline-flex rounded-sm border border-line-strong bg-card p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          onClick={() => onChange(o.value)}
          className={cx('h-8 rounded-xs px-3 text-[13px] font-medium whitespace-nowrap transition-colors', o.value === value ? 'bg-primary text-white' : 'text-ink-2 hover:bg-muted')}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
