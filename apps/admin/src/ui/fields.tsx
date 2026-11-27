import { Checkbox as RCheckbox, Select as RSelect, Switch as RSwitch } from 'radix-ui';
import { Check, ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import { Children, createContext, forwardRef, Fragment, isValidElement, useContext, useEffect, useId, useState, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react';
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

/** A value Radix accepts for the "nothing chosen" option (it reserves the empty string). */
const EMPTY = '__none__';
type Opt = { value: string; label: ReactNode; text: string; disabled?: boolean };

const textOf = (n: ReactNode): string =>
  n == null || typeof n === 'boolean' ? '' : typeof n === 'string' || typeof n === 'number' ? String(n) : Array.isArray(n) ? n.map(textOf).join('') : isValidElement<{ children?: ReactNode }>(n) ? textOf(n.props.children) : '';

/** Reads <option> children (through fragments, arrays and conditionals) into a list. */
function readOptions(children: ReactNode, out: Opt[] = []): Opt[] {
  Children.forEach(children, (c) => {
    if (!isValidElement<{ value?: string | number; children?: ReactNode; disabled?: boolean }>(c)) return;
    if (c.type === Fragment) return void readOptions(c.props.children, out);
    if (c.type !== 'option') return;
    const text = textOf(c.props.children);
    out.push({ value: String(c.props.value ?? text), label: c.props.children, text, disabled: c.props.disabled });
  });
  return out;
}

type SelectProps = {
  value?: string | number | null;
  /** Same shape as a native select's change event, so call sites read e.target.value. */
  onChange?: (e: { target: { value: string } }) => void;
  children?: ReactNode;
  disabled?: boolean;
  invalid?: boolean;
  className?: string;
  id?: string;
  placeholder?: string;
  'aria-label'?: string;
};

/**
 * The dashboard's dropdown. Takes <option> children like a native select, but draws its own
 * list (Radix Select: keyboard, type-ahead, works inside dialogs, flips near the screen edge).
 */
export const Select = forwardRef<HTMLButtonElement, SelectProps>(function Select({ className, invalid, children, id, value, onChange, disabled, placeholder, 'aria-label': ariaLabel }, ref) {
  const fid = useFieldId(id);
  const options = readOptions(children);
  const toKey = (v: string) => (v === '' ? EMPTY : v);
  // A value with no matching option shows the placeholder instead of a blank box.
  const current = value == null ? '' : String(value);
  const selected = options.some((o) => o.value === current) ? toKey(current) : '';
  return (
    <RSelect.Root value={selected} onValueChange={(v) => onChange?.({ target: { value: v === EMPTY ? '' : v } })} disabled={disabled}>
      <RSelect.Trigger
        ref={ref}
        id={fid}
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        className={cx(inputClass, 'group flex cursor-pointer items-center justify-between gap-2 pr-2.5 text-left data-[placeholder]:text-ink-3 data-[state=open]:border-ink disabled:cursor-not-allowed', className)}
      >
        <span className="min-w-0 flex-1 truncate">
          <RSelect.Value placeholder={placeholder} />
        </span>
        <RSelect.Icon asChild>
          <ChevronDown className="size-4 shrink-0 text-ink-2 transition-transform group-data-[state=open]:rotate-180" />
        </RSelect.Icon>
      </RSelect.Trigger>
      <RSelect.Portal>
        <RSelect.Content
          position="popper"
          sideOffset={4}
          collisionPadding={8}
          className="z-[60] max-h-[min(320px,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] max-w-[min(420px,calc(100vw-16px))] animate-pop-in overflow-hidden rounded-sm border border-line-strong bg-card shadow-lg"
        >
          <RSelect.ScrollUpButton className="flex h-6 items-center justify-center text-ink-2">
            <ChevronUp className="size-4" />
          </RSelect.ScrollUpButton>
          <RSelect.Viewport className="p-1">
            {options.map((o) => (
              <RSelect.Item
                key={o.value}
                value={toKey(o.value)}
                textValue={o.text}
                disabled={o.disabled}
                className="relative flex min-h-9 cursor-pointer items-center rounded-xs py-1.5 pr-3 pl-8 text-sm outline-none select-none data-[disabled]:cursor-not-allowed data-[disabled]:text-ink-3 data-[highlighted]:bg-muted data-[state=checked]:font-medium"
              >
                <RSelect.ItemIndicator className="absolute left-2.5 inline-flex">
                  <Check className="size-4 text-primary" strokeWidth={2.5} />
                </RSelect.ItemIndicator>
                <RSelect.ItemText>{o.label}</RSelect.ItemText>
              </RSelect.Item>
            ))}
          </RSelect.Viewport>
          <RSelect.ScrollDownButton className="flex h-6 items-center justify-center text-ink-2">
            <ChevronDown className="size-4" />
          </RSelect.ScrollDownButton>
        </RSelect.Content>
      </RSelect.Portal>
    </RSelect.Root>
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
