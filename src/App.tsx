import { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '@/lib/queryClient';
import { Card } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { ToastProvider } from '@/components/ui/Toast';
import { AuthProvider } from '@/features/auth/AuthProvider';
import {
  AuthRoute,
  InvitePartnerRoute,
  OnboardingRoute,
  PublicOnlyRoute,
  WorkspaceReadyRoute,
} from '@/features/auth/RouteGuards';

const LoginPage = lazy(() =>
  import('@/features/auth/LoginPage').then((m) => ({ default: m.LoginPage })),
);
const RegisterPage = lazy(() =>
  import('@/features/auth/RegisterPage').then((m) => ({
    default: m.RegisterPage,
  })),
);
const ForgotPasswordPage = lazy(() =>
  import('@/features/auth/ForgotPasswordPage').then((m) => ({
    default: m.ForgotPasswordPage,
  })),
);
const ResetPasswordPage = lazy(() =>
  import('@/features/auth/ResetPasswordPage').then((m) => ({
    default: m.ResetPasswordPage,
  })),
);
const WorkspaceOnboardingPage = lazy(() =>
  import('@/features/workspace/WorkspaceOnboardingPage').then((m) => ({
    default: m.WorkspaceOnboardingPage,
  })),
);
const InvitationPendingPage = lazy(() =>
  import('@/features/workspace/InvitationPendingPage').then((m) => ({
    default: m.InvitationPendingPage,
  })),
);
const AcceptInvitePage = lazy(() =>
  import('@/features/workspace/AcceptInvitePage').then((m) => ({
    default: m.AcceptInvitePage,
  })),
);
const ExpensesPage = lazy(() =>
  import('@/features/expenses/ExpensesPage').then((m) => ({
    default: m.ExpensesPage,
  })),
);
const NewExpensePage = lazy(() =>
  import('@/features/expenses/NewExpensePage').then((m) => ({
    default: m.NewExpensePage,
  })),
);
const ExpenseDetailPage = lazy(() =>
  import('@/features/expenses/ExpenseDetailPage').then((m) => ({
    default: m.ExpenseDetailPage,
  })),
);
const EditExpensePage = lazy(() =>
  import('@/features/expenses/EditExpensePage').then((m) => ({
    default: m.EditExpensePage,
  })),
);
const DashboardPage = lazy(() =>
  import('@/features/split-bill/DashboardPage').then((m) => ({
    default: m.DashboardPage,
  })),
);
const SplitBillPage = lazy(() =>
  import('@/features/split-bill/SplitBillPage').then((m) => ({
    default: m.SplitBillPage,
  })),
);
const SettlementsPage = lazy(() =>
  import('@/features/settlements/SettlementsPage').then((m) => ({
    default: m.SettlementsPage,
  })),
);
const ReportsPage = lazy(() =>
  import('@/features/reports/ReportsPage').then((m) => ({
    default: m.ReportsPage,
  })),
);
const SettingsPage = lazy(() =>
  import('@/features/settings/SettingsPage').then((m) => ({
    default: m.SettingsPage,
  })),
);

function RouteLoadingFallback() {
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

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AuthProvider>
          <BrowserRouter>
            <Suspense fallback={<RouteLoadingFallback />}>
              <Routes>
                {/* Public auth routes */}
                <Route element={<PublicOnlyRoute />}>
                  <Route path="/login" element={<LoginPage />} />
                  <Route path="/register" element={<RegisterPage />} />
                  <Route
                    path="/forgot-password"
                    element={<ForgotPasswordPage />}
                  />
                </Route>

                {/* Password reset callback (public entry, session validated inside) */}
                <Route path="/reset-password" element={<ResetPasswordPage />} />

                {/* Public invitation preview & acceptance */}
                <Route path="/invite/:token" element={<AcceptInvitePage />} />

                {/* Authenticated workspace onboarding & waiting screens */}
                <Route element={<AuthRoute />}>
                  <Route element={<OnboardingRoute />}>
                    <Route
                      path="/onboarding"
                      element={<WorkspaceOnboardingPage />}
                    />
                  </Route>

                  <Route element={<InvitePartnerRoute />}>
                    <Route
                      path="/invite-partner"
                      element={<InvitationPendingPage />}
                    />
                  </Route>

                  {/* Active 2-member workspace routes */}
                  <Route element={<WorkspaceReadyRoute />}>
                    <Route path="/dashboard" element={<DashboardPage />} />
                    <Route path="/expenses" element={<ExpensesPage />} />
                    <Route path="/expenses/new" element={<NewExpensePage />} />
                    <Route
                      path="/expenses/:id"
                      element={<ExpenseDetailPage />}
                    />
                    <Route
                      path="/expenses/:id/edit"
                      element={<EditExpensePage />}
                    />
                    <Route path="/split-bill" element={<SplitBillPage />} />
                    <Route path="/settlements" element={<SettlementsPage />} />
                    <Route path="/reports" element={<ReportsPage />} />
                    <Route path="/settings" element={<SettingsPage />} />
                  </Route>
                </Route>

                {/* Fallback */}
                <Route
                  path="*"
                  element={<Navigate to="/dashboard" replace />}
                />
              </Routes>
            </Suspense>
          </BrowserRouter>
        </AuthProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}

export default App;
