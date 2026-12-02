import { useState } from 'react';
import { NavLink } from 'react-router-dom';
import {
  LayoutDashboard,
  ReceiptText,
  Scale,
  HandCoins,
  Menu,
  BarChart3,
  Settings,
  LogOut,
  X,
  Users,
} from 'lucide-react';
import type { WorkspaceContextData } from '@/types/domain';

interface MobileNavProps {
  workspace: WorkspaceContextData;
  onLogout: () => void;
  isLoggingOut?: boolean;
}

const primaryTabs = [
  { to: '/dashboard', label: 'Home', icon: LayoutDashboard },
  { to: '/expenses', label: 'Expenses', icon: ReceiptText },
  { to: '/split-bill', label: 'Balance', icon: Scale },
  { to: '/settlements', label: 'Settle', icon: HandCoins },
];

export function MobileNav({
  workspace,
  onLogout,
  isLoggingOut = false,
}: MobileNavProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  return (
    <>
      <nav
        aria-label="Mobile Navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-[#111821] border-t border-[#263241] px-1 py-1.5"
      >
        <div className="grid grid-cols-5 gap-1">
          {primaryTabs.map((tab) => {
            const Icon = tab.icon;
            return (
              <NavLink
                key={tab.to}
                to={tab.to}
                className={({ isActive }) =>
                  [
                    'flex flex-col items-center justify-center gap-1 rounded-xl py-1.5 text-[11px] font-medium transition-colors min-h-[48px]',
                    isActive
                      ? 'text-[#22C58B] bg-[#1B2632]'
                      : 'text-[#929EAD] hover:text-[#F3F6FA]',
                  ].join(' ')
                }
              >
                <Icon className="h-4 w-4" />
                <span className="truncate">{tab.label}</span>
              </NavLink>
            );
          })}

          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="flex flex-col items-center justify-center gap-1 rounded-xl py-1.5 text-[11px] font-medium text-[#929EAD] hover:text-[#F3F6FA] min-h-[48px] cursor-pointer"
          >
            <Menu className="h-4 w-4" />
            <span>Menu</span>
          </button>
        </div>
      </nav>

      {drawerOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex justify-end bg-black/70">
          <div className="w-72 max-w-[85vw] h-full bg-[#111821] border-l border-[#263241] p-4 flex flex-col justify-between">
            <div className="space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-[#263241]">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#F3F6FA] truncate">
                    {workspace.space.name}
                  </p>
                  <p className="text-xs text-[#929EAD]">Menu Workspace</p>
                </div>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Tutup menu"
                  className="rounded-lg p-1.5 text-[#929EAD] hover:text-[#F3F6FA] hover:bg-[#1B2632]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-1">
                <NavLink
                  to="/reports"
                  onClick={() => setDrawerOpen(false)}
                  className={({ isActive }) =>
                    [
                      'flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-medium',
                      isActive
                        ? 'bg-[#1B2632] text-[#F3F6FA]'
                        : 'text-[#929EAD] hover:text-[#F3F6FA]',
                    ].join(' ')
                  }
                >
                  <BarChart3 className="h-4 w-4" />
                  <span>Reports</span>
                </NavLink>
                <NavLink
                  to="/settings"
                  onClick={() => setDrawerOpen(false)}
                  className={({ isActive }) =>
                    [
                      'flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-medium',
                      isActive
                        ? 'bg-[#1B2632] text-[#F3F6FA]'
                        : 'text-[#929EAD] hover:text-[#F3F6FA]',
                    ].join(' ')
                  }
                >
                  <Settings className="h-4 w-4" />
                  <span>Settings</span>
                </NavLink>
              </div>

              <div className="rounded-xl bg-[#151D27] border border-[#263241] p-3 space-y-2">
                <div className="flex items-center gap-2 text-xs font-medium text-[#929EAD]">
                  <Users className="h-3.5 w-3.5 text-[#22C58B]" />
                  <span>Anggota ({workspace.members.length}/2)</span>
                </div>
                {workspace.members.map((member) => (
                  <div
                    key={member.user_id}
                    className="flex items-center justify-between text-xs"
                  >
                    <span className="truncate text-[#F3F6FA]">
                      {member.display_name}
                      {member.user_id === workspace.currentUserMember.user_id
                        ? ' (Anda)'
                        : ''}
                    </span>
                    <span className="text-[10px] uppercase text-[#929EAD]">
                      {member.role}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setDrawerOpen(false);
                onLogout();
              }}
              disabled={isLoggingOut}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#263241] bg-[#151D27] px-3 py-3 text-sm font-medium text-[#F16B75] cursor-pointer disabled:opacity-50"
            >
              <LogOut className="h-4 w-4" />
              <span>{isLoggingOut ? 'Keluar...' : 'Logout'}</span>
            </button>
          </div>
        </div>
      )}
    </>
  );
}
