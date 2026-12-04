import type { ReactNode } from 'react';
import brandIcon from '@/assets/brand-icon.png';

interface TopbarProps {
  title: string;
  subtitle?: string;
  workspaceName: string;
  rightSlot?: ReactNode;
}

export function Topbar({
  title,
  subtitle,
  workspaceName,
  rightSlot,
}: TopbarProps) {
  return (
    <header className="sticky top-0 z-30 bg-[#0B0F14]/90 backdrop-blur-sm border-b border-[#263241]">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3.5 sm:px-6 lg:px-8">
        <div className="min-w-0">
          <div className="flex items-center gap-2 lg:hidden mb-0.5">
            <img
              src={brandIcon}
              alt="Shared Expense"
              className="h-4 w-4 shrink-0 rounded border border-[#22C58B]/30 object-cover"
            />
            <span className="text-[11px] font-medium text-[#929EAD] truncate">
              {workspaceName}
            </span>
          </div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-[#F3F6FA] truncate">
            {title}
          </h1>
          {subtitle && (
            <p className="text-xs sm:text-sm text-[#929EAD] truncate">
              {subtitle}
            </p>
          )}
        </div>
        {rightSlot && <div className="shrink-0">{rightSlot}</div>}
      </div>
    </header>
  );
}
