import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useRef,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from 'react';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { Selector, type SelectorProps, type SelectorOptionType } from '@astryxdesign/core/Selector';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';

// The transaction owner also disables controls rendered in Astryx portals.
export const FormDisabled = createContext(false);
type LabelProps = {
  label: string;
  hint?: string;
  error?: string;
  hideLabel?: boolean;
};
type ValueProps = { value: string; onChange: (value: string) => void };

// Same 24px outline artwork and 1.5 stroke as the Astryx eyeSlash fallback,
// which has no open-eye counterpart.
function EyeIcon({ crossed }: { crossed: boolean }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden="true">
      {crossed ? (
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M3.98 8.223A10.477 10.477 0 001.934 12c1.292 4.338 5.31 7.5 10.066 7.5.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0112 4.5c4.756 0 8.773 3.162 10.065 7.498a10.523 10.523 0 01-4.293 5.774M6.228 6.228L3 3m3.228 3.228l3.65 3.65m7.894 7.894L21 21m-3.228-3.228l-3.65-3.65m0 0a3 3 0 10-4.243-4.243m4.242 4.242L9.88 9.88"
        />
      ) : (
        <>
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z"
          />
          <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
        </>
      )}
    </svg>
  );
}

export function focusField(id: string): void {
  const field = document.getElementById(id);
  const control = field?.matches('input, textarea, button')
    ? field
    : field?.querySelector<HTMLElement>('input, textarea, button');
  control?.focus();
}

export function Input({
  label,
  hint,
  error,
  hideLabel,
  id,
  type = 'text',
  revealable = false,
  revealLabel,
  concealLabel,
  disabled,
  required,
  readOnly,
  autoFocus,
  className,
  onChange,
  ...props
}: LabelProps &
  ValueProps &
  Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'size' | 'type' | 'autoCapitalize'> & {
    type?: 'text' | 'password' | 'email' | 'url' | 'number' | 'search';
    /** Adds a button that switches a password field between masked and visible. */
    revealable?: boolean;
    /** Accessible name of the button while the value is masked. */
    revealLabel?: string;
    /** Accessible name of the button while the value is visible. */
    concealLabel?: string;
  }) {
  const locked = useContext(FormDisabled);
  const [revealed, setRevealed] = useState(false);
  const fieldRef = useRef<HTMLDivElement>(null);
  const revealRef = useRef<HTMLButtonElement>(null);
  const shownType = revealable
    ? revealed
      ? 'text'
      : 'password'
    : type === 'number' || type === 'url' || type === 'search'
      ? 'text'
      : type;
  // TextInput keeps its end for the clear button and status icon, so the
  // reveal control has to be moved into the input shell after render. The
  // shell marks itself as a pressable container, and that marker counts as an
  // interactive ancestor, so the shell would swallow the button's click.
  useEffect(() => {
    const button = revealRef.current;
    const shell = fieldRef.current?.querySelector<HTMLElement>('.astryx-text-input');
    if (!button || !shell) return;
    shell.removeAttribute('data-pressable-container');
    if (button.parentElement !== shell) shell.append(button);
  }, [revealable]);
  return (
    <div className={`field${revealable ? ' field-revealable' : ''}${className ? ` ${className}` : ''}`} id={id} ref={fieldRef}>
      <TextInput
        {...props}
        label={label}
        isLabelHidden={hideLabel}
        size="lg"
        width="100%"
        type={shownType}
        role={type === 'search' ? 'searchbox' : undefined}
        {...{
          required,
          inputMode: type === 'number' ? 'decimal' : type === 'url' ? 'url' : props.inputMode,
        }}
        isRequired={required}
        isDisabled={locked || disabled}
        isReadOnly={readOnly}
        hasAutoFocus={autoFocus}
        status={error || props['aria-invalid'] ? { type: 'error', message: error } : undefined}
        statusVariant="detached"
        onChange={onChange}
      />
      {hint ? <p className="hint">{hint}</p> : null}
      {revealable ? (
        <button
          ref={revealRef}
          type="button"
          className="field-reveal"
          aria-pressed={revealed}
          aria-label={revealed ? concealLabel : revealLabel}
          disabled={locked || disabled}
          onClick={() => setRevealed((current) => !current)}
        >
          <EyeIcon crossed={revealed} />
        </button>
      ) : null}
    </div>
  );
}

export function selectPresentation(): 'popover' | 'bottom-sheet' {
  // Firefox 140–146 does not implement the anchor positioning used by Astryx.
  return CSS.supports('position-anchor', '--control') ? 'popover' : 'bottom-sheet';
}

export function Select({
  label,
  hint,
  error,
  hideLabel,
  disabled,
  className,
  ...props
}: LabelProps &
  Omit<SelectorProps<SelectorOptionType>, 'label' | 'hasClear' | 'value' | 'onChange'> &
  ValueProps & { disabled?: boolean; className?: string }) {
  const locked = useContext(FormDisabled);
  return (
    <div className={`field${className ? ` ${className}` : ''}`}>
      {/* Astryx 0.6.5 disables the trigger but leaves an already open surface.
        Reset its private open state when a transaction locks the field. */}
      <Selector
        {...props}
        key={locked || disabled ? 'disabled' : 'enabled'}
        label={label}
        isLabelHidden={hideLabel}
        isDisabled={locked || disabled}
        size="lg"
        width="100%"
        presentation={selectPresentation()}
        status={error || props['aria-invalid'] ? { type: 'error', message: error } : undefined}
        statusVariant="detached"
      />
      {hint ? <p className="hint">{hint}</p> : null}
    </div>
  );
}

export function Textarea({
  label,
  hint,
  error,
  hideLabel,
  id,
  disabled,
  required,
  readOnly,
  autoFocus,
  spellCheck,
  maxLength,
  className,
  onChange,
  ...props
}: LabelProps & ValueProps & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange' | 'autoCapitalize'>) {
  const locked = useContext(FormDisabled);
  const limit = useCallback(
    (element: HTMLTextAreaElement | null) => {
      // Astryx maxLength is a soft grapheme counter; these editors retain their
      // existing hard UTF-16 limit as well as parser/schema validation on save.
      if (element && maxLength !== undefined) element.maxLength = maxLength;
    },
    [maxLength],
  );
  return (
    <div className={`field${className ? ` ${className}` : ''}`} id={id}>
      <TextArea
        {...props}
        ref={limit}
        label={label}
        isLabelHidden={hideLabel}
        size="lg"
        width="100%"
        {...{ required }}
        isRequired={required}
        isDisabled={locked || disabled}
        isReadOnly={readOnly}
        hasAutoFocus={autoFocus}
        hasSpellCheck={spellCheck === undefined ? true : spellCheck === true || spellCheck === 'true'}
        status={error || props['aria-invalid'] ? { type: 'error', message: error } : undefined}
        statusVariant="detached"
        onChange={onChange}
      />
      {hint ? <p className="hint">{hint}</p> : null}
    </div>
  );
}

export function Check({
  id,
  label,
  checked,
  onChange,
  hint,
  disabled,
  children,
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  hint?: string;
  disabled?: boolean;
  /** Extra content shown under the checkbox, such as a notice with an action. */
  children?: ReactNode;
}) {
  const locked = useContext(FormDisabled);
  return (
    <div className="field" id={id}>
      <CheckboxInput
        label={label}
        value={checked}
        onChange={onChange}
        isDisabled={locked || disabled}
        description={hint}
        width="100%"
      />
      {children}
    </div>
  );
}

export function Brand({ children }: { children?: ReactNode }) {
  return (
    <div className="brand">
      <img src="icons/icon128.png" alt="" />
      <strong>云译</strong>
      {children}
    </div>
  );
}
