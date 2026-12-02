import { useState, type ReactNode } from 'react';
import { Sidebar } from './Sidebar';
import { MobileNav } from './MobileNav';
import { Topbar } from './Topbar';
import { useAuth } from '@/features/auth/useAuth';
import type { WorkspaceContextData } from '@/types/domain';

interface AppShellProps {
  title: string;
  subtitle?: string;
  rightSlot?: ReactNode;
  workspace: WorkspaceContextData;
  children: ReactNode;
}

export function AppShell({
  title,
  subtitle,
  rightSlot,
  workspace,
  children,
}: AppShellProps) {
  const { signOut } = useAuth();
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const handleLogout = async () => {
    setIsLoggingOut(true);
    try {
      await signOut();
    } finally {
      setIsLoggingOut(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B0F14] text-[#F3F6FA]">
      <Sidebar
        workspace={workspace}
        onLogout={handleLogout}
        isLoggingOut={isLoggingOut}
      />
      <div className="lg:pl-64 flex flex-col min-h-screen">
        <Topbar
          title={title}
          subtitle={subtitle}
          workspaceName={workspace.space.name}
          rightSlot={rightSlot}
        />
        <main className="flex-1 mx-auto w-full max-w-6xl px-4 py-5 pb-24 sm:px-6 lg:px-8 lg:py-7 lg:pb-10">
          {children}
        </main>
      </div>
      <MobileNav
        workspace={workspace}
        onLogout={handleLogout}
        isLoggingOut={isLoggingOut}
      />
    </div>
  );
}
