import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '@/lib/queryClient';
import { ToastProvider } from '@/components/ui/Toast';
import { AuthProvider } from '@/features/auth/AuthProvider';
import {
  AuthRoute,
  InvitePartnerRoute,
  OnboardingRoute,
  PublicOnlyRoute,
  WorkspaceReadyRoute,
} from '@/features/auth/RouteGuards';
import { LoginPage } from '@/features/auth/LoginPage';
import { RegisterPage } from '@/features/auth/RegisterPage';
import { ForgotPasswordPage } from '@/features/auth/ForgotPasswordPage';
import { ResetPasswordPage } from '@/features/auth/ResetPasswordPage';
import { WorkspaceOnboardingPage } from '@/features/workspace/WorkspaceOnboardingPage';
import { InvitationPendingPage } from '@/features/workspace/InvitationPendingPage';
import { AcceptInvitePage } from '@/features/workspace/AcceptInvitePage';
import { Phase1DashboardPlaceholder } from '@/features/workspace/Phase1DashboardPlaceholder';
import { ExpensesPage } from '@/features/expenses/ExpensesPage';
import { NewExpensePage } from '@/features/expenses/NewExpensePage';
import { ExpenseDetailPage } from '@/features/expenses/ExpenseDetailPage';
import { EditExpensePage } from '@/features/expenses/EditExpensePage';
import { SettingsPage } from '@/features/settings/SettingsPage';

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AuthProvider>
          <BrowserRouter>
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
                  <Route
                    path="/dashboard"
                    element={
                      <Phase1DashboardPlaceholder
                        pageTitle="Dashboard"
                        phaseHint="Ringkasan Net Balance akan aktif pada Fase 3."
                      />
                    }
                  />
                  <Route path="/expenses" element={<ExpensesPage />} />
                  <Route path="/expenses/new" element={<NewExpensePage />} />
                  <Route path="/expenses/:id" element={<ExpenseDetailPage />} />
                  <Route path="/expenses/:id/edit" element={<EditExpensePage />} />
                  <Route
                    path="/split-bill"
                    element={
                      <Phase1DashboardPlaceholder
                        pageTitle="Split Bill"
                        phaseHint="Rincian Net Balance & kompensasi pembayaran akan aktif pada Fase 3."
                      />
                    }
                  />
                  <Route
                    path="/settlements"
                    element={
                      <Phase1DashboardPlaceholder
                        pageTitle="Settlement"
                        phaseHint="Partial & full settlement serta reversal akan aktif pada Fase 4."
                      />
                    }
                  />
                  <Route
                    path="/reports"
                    element={
                      <Phase1DashboardPlaceholder
                        pageTitle="Reports"
                        phaseHint="Laporan keuangan bulanan akan aktif pada Fase 5."
                      />
                    }
                  />
                  <Route path="/settings" element={<SettingsPage />} />
                </Route>
              </Route>

              {/* Fallback */}
              <Route path="*" element={<Navigate to="/dashboard" replace />} />
            </Routes>
          </BrowserRouter>
        </AuthProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}

export default App;
