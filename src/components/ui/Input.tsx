import { forwardRef, type InputHTMLAttributes } from 'react';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  hint?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ label, error, hint, id, className = '', ...props }, ref) => {
    const inputId = id || props.name;

    return (
      <div className="w-full space-y-1.5">
        {label && (
          <label
            htmlFor={inputId}
            className="block text-xs font-medium text-[#929EAD]"
          >
            {label}
          </label>
        )}
        <input
          ref={ref}
          id={inputId}
          className={[
            'w-full h-11 rounded-xl bg-[#0B0F14] border px-3.5 text-sm text-[#F3F6FA] placeholder:text-[#929EAD]/60 focus:outline-none focus:ring-2 transition-colors disabled:opacity-50',
            error
              ? 'border-[#F16B75] focus:ring-[#F16B75]/30'
              : 'border-[#263241] focus:border-[#22C58B] focus:ring-[#22C58B]/25',
            className,
          ].join(' ')}
          {...props}
        />
        {error ? (
          <p className="text-xs text-[#F16B75]">{error}</p>
        ) : hint ? (
          <p className="text-xs text-[#929EAD]">{hint}</p>
        ) : null}
      </div>
    );
  },
);

Input.displayName = 'Input';
