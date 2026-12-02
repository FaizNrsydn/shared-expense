import { Navigate, Outlet, useLocation, useSearchParams } from 'react-router-dom';
import { AlertCircle } from 'lucide-react';
import { useAuth } from './useAuth';
import { useWorkspace } from '@/features/workspace/useWorkspace';
import { WorkspaceRealtimeProvider } from '@/features/split-bill/WorkspaceRealtimeProvider';
import { getSafeRedirectPath } from '@/utils/navigation';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';

function FullScreenLoading() {
  return (
    <div className="min-h-screen bg-[#0B0F14] flex items-center justify-center p-4">
      <Card className="w-full max-w-md p-6 space-y-4">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-2/3" />
      </Card>
    </div>
  );
}

function WorkspaceErrorScreen({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  const { signOut } = useAuth();

  return (
    <div className="min-h-screen bg-[#0B0F14] flex items-center justify-center p-4">
      <Card className="w-full max-w-md p-6 space-y-4 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F16B75]/15 text-[#F16B75]">
          <AlertCircle className="h-6 w-6" />
        </div>
        <h2 className="text-lg font-semibold text-[#F3F6FA]">
          Gagal Memuat Workspace
        </h2>
        <p className="text-xs text-[#929EAD]">{message}</p>
        <div className="flex gap-2.5 justify-center">
          <Button onClick={onRetry}>Coba Lagi</Button>
          <Button variant="secondary" onClick={() => void signOut()}>
            Logout
          </Button>
        </div>
      </Card>
    </div>
  );
}

export function PublicOnlyRoute() {
  const { user, isLoading, isPasswordRecovery } = useAuth();
  const [searchParams] = useSearchParams();
  const redirectTarget = searchParams.get('redirect');

  if (isLoading) return <FullScreenLoading />;
  if (user && !isPasswordRecovery) {
    return <Navigate to={getSafeRedirectPath(redirectTarget)} replace />;
  }

  return <Outlet />;
}

export function AuthRoute() {
  const { user, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) return <FullScreenLoading />;
  if (!user) {
    const redirect = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?redirect=${redirect}`} replace />;
  }

  return <Outlet />;
}

export function OnboardingRoute() {
  const { data: workspace, isLoading, error, refetch } = useWorkspace();

  if (isLoading) return <FullScreenLoading />;
  if (error) {
    return (
      <WorkspaceErrorScreen
        message={error instanceof Error ? error.message : 'Terjadi kesalahan.'}
        onRetry={() => void refetch()}
      />
    );
  }
  if (workspace && !workspace.isReady) {
    return <Navigate to="/invite-partner" replace />;
  }
  if (workspace?.isReady) {
    return <Navigate to="/dashboard" replace />;
  }

  return <Outlet />;
}

export function InvitePartnerRoute() {
  const { data: workspace, isLoading, error, refetch } = useWorkspace();

  if (isLoading) return <FullScreenLoading />;
  if (error) {
    return (
      <WorkspaceErrorScreen
        message={error instanceof Error ? error.message : 'Terjadi kesalahan.'}
        onRetry={() => void refetch()}
      />
    );
  }
  if (!workspace) {
    return <Navigate to="/onboarding" replace />;
  }
  if (workspace.isReady) {
    return <Navigate to="/dashboard" replace />;
  }

  return <Outlet />;
}

export function WorkspaceReadyRoute() {
  const { data: workspace, isLoading, error, refetch } = useWorkspace();

  if (isLoading) return <FullScreenLoading />;
  if (error) {
    return (
      <WorkspaceErrorScreen
        message={error instanceof Error ? error.message : 'Terjadi kesalahan.'}
        onRetry={() => void refetch()}
      />
    );
  }
  if (!workspace) {
    return <Navigate to="/onboarding" replace />;
  }
  if (!workspace.isReady) {
    return <Navigate to="/invite-partner" replace />;
  }

  return (
    <WorkspaceRealtimeProvider spaceId={workspace.space.id}>
      <Outlet context={workspace} />
    </WorkspaceRealtimeProvider>
  );
}
