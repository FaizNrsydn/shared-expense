import type { ReactNode } from 'react';

type BadgeVariant = 'neutral' | 'green' | 'red' | 'warning';

interface BadgeProps {
  variant?: BadgeVariant;
  children: ReactNode;
  className?: string;
}

const variantClasses: Record<BadgeVariant, string> = {
  neutral: 'bg-[#1B2632] text-[#929EAD] border-[#263241]',
  green: 'bg-[#22C58B]/15 text-[#22C58B] border-[#22C58B]/30',
  red: 'bg-[#F16B75]/15 text-[#F16B75] border-[#F16B75]/30',
  warning: 'bg-[#F4B860]/15 text-[#F4B860] border-[#F4B860]/30',
};

export function Badge({
  variant = 'neutral',
  children,
  className = '',
}: BadgeProps) {
  return (
    <span
      className={[
        'inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium',
        variantClasses[variant],
        className,
      ].join(' ')}
    >
      {children}
    </span>
  );
}
