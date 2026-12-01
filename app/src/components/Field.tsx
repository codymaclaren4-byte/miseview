import type { InputHTMLAttributes } from 'react';

type Props = InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  name: string;
  hint?: string;
  errors?: string[];
};

export function Field({ label, name, hint, errors, id, ...input }: Props) {
  const inputId = id ?? `f-${name}`;
  const errId = `${inputId}-err`;
  const hintId = `${inputId}-hint`;
  const describedBy = [hint ? hintId : null, errors?.length ? errId : null].filter(Boolean).join(' ') || undefined;
  return (
    <label className="f" htmlFor={inputId}>
      <span>{label}</span>
      <input id={inputId} name={name} aria-invalid={errors?.length ? true : undefined} aria-describedby={describedBy} {...input} />
      {hint && <small id={hintId} className="hint">{hint}</small>}
      {errors?.length ? <span id={errId} className="err-msg" role="alert">{errors[0]}</span> : null}
    </label>
  );
}

export function FormError({ message }: { message?: string }) {
  if (!message) return null;
  return <p className="form-status err" role="alert">{message}</p>;
}
