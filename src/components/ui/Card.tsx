import type { HTMLAttributes, ReactNode } from 'react';

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  elevated?: boolean;
  children: ReactNode;
}

export function Card({
  elevated = false,
  className = '',
  children,
  ...props
}: CardProps) {
  return (
    <div
      className={[
        'rounded-2xl border border-[#263241]',
        elevated ? 'bg-[#1B2632]' : 'bg-[#151D27]',
        className,
      ].join(' ')}
      {...props}
    >
      {children}
    </div>
  );
}
