import { NavLink } from 'react-router-dom';
import {
  LayoutDashboard,
  ReceiptText,
  Scale,
  HandCoins,
  BarChart3,
  Settings,
  LogOut,
  Users,
} from 'lucide-react';
import brandIcon from '@/assets/brand-icon.png';
import type { WorkspaceContextData } from '@/types/domain';

interface SidebarProps {
  workspace: WorkspaceContextData;
  onLogout: () => void;
  isLoggingOut?: boolean;
}

const navItems = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/expenses', label: 'Expenses', icon: ReceiptText },
  { to: '/split-bill', label: 'Split Bill', icon: Scale },
  { to: '/settlements', label: 'Settlement', icon: HandCoins },
  { to: '/reports', label: 'Reports', icon: BarChart3 },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export function Sidebar({
  workspace,
  onLogout,
  isLoggingOut = false,
}: SidebarProps) {
  return (
    <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-[#111821] border-r border-[#263241]">
      <div className="flex h-16 items-center gap-2.5 px-5 border-b border-[#263241]">
        <img
          src={brandIcon}
          alt="Shared Expense"
          className="h-9 w-9 shrink-0 rounded-xl border border-[#22C58B]/30 object-cover"
        />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-[#F3F6FA] truncate">
            Shared Expense
          </p>
          <p className="text-[11px] text-[#929EAD] truncate">
            {workspace.space.name}
          </p>
        </div>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                [
                  'flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors',
                  isActive
                    ? 'bg-[#1B2632] text-[#F3F6FA] border border-[#263241]'
                    : 'text-[#929EAD] hover:text-[#F3F6FA] hover:bg-[#151D27] border border-transparent',
                ].join(' ')
              }
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{item.label}</span>
            </NavLink>
          );
        })}
      </nav>

      <div className="p-3 border-t border-[#263241] space-y-3">
        <div className="rounded-xl bg-[#151D27] border border-[#263241] p-3 space-y-2">
          <div className="flex items-center gap-2 text-xs font-medium text-[#929EAD]">
            <Users className="h-3.5 w-3.5 text-[#22C58B]" />
            <span>Anggota Workspace ({workspace.members.length}/2)</span>
          </div>
          <div className="space-y-1.5">
            {workspace.members.map((member) => (
              <div
                key={member.user_id}
                className="flex items-center justify-between gap-2 text-xs"
              >
                <span className="truncate text-[#F3F6FA]">
                  {member.display_name}
                  {member.user_id === workspace.currentUserMember.user_id
                    ? ' (Anda)'
                    : ''}
                </span>
                <span className="shrink-0 rounded-md bg-[#1B2632] px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-[#929EAD]">
                  {member.role}
                </span>
              </div>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={onLogout}
          disabled={isLoggingOut}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#263241] bg-[#151D27] px-3 py-2.5 text-xs font-medium text-[#929EAD] hover:text-[#F16B75] hover:border-[#F16B75]/40 transition-colors cursor-pointer disabled:opacity-50"
        >
          <LogOut className="h-4 w-4" />
          <span>{isLoggingOut ? 'Keluar...' : 'Logout'}</span>
        </button>
      </div>
    </aside>
  );
}
