import type { ReactNode } from 'react';
import { Card } from './Card';

interface EmptyStateProps {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: EmptyStateProps) {
  return (
    <Card className="p-8 text-center">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#1B2632] border border-[#263241] text-[#929EAD]">
        {icon}
      </div>
      <h3 className="mt-4 text-base font-semibold text-[#F3F6FA]">{title}</h3>
      <p className="mx-auto mt-1.5 max-w-sm text-sm text-[#929EAD]">
        {description}
      </p>
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </Card>
  );
}
