import { useOutletContext } from 'react-router-dom';
import { CheckCircle2, ShieldCheck, Users } from 'lucide-react';
import { AppShell } from '@/components/layout/AppShell';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import type { WorkspaceContextData } from '@/types/domain';

interface Phase1PlaceholderProps {
  pageTitle: string;
  phaseHint: string;
}

export function Phase1DashboardPlaceholder({
  pageTitle,
  phaseHint,
}: Phase1PlaceholderProps) {
  const workspace = useOutletContext<WorkspaceContextData>();

  return (
    <AppShell
      title={pageTitle}
      subtitle={`Workspace aktif: ${workspace.space.name} (${workspace.space.currency})`}
      workspace={workspace}
    >
      <div className="space-y-6">
        <Card className="p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#22C58B]/15 text-[#22C58B]">
                <CheckCircle2 className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-[#F3F6FA]">
                  Workspace Siap Digunakan (2/2 Anggota)
                </h2>
                <p className="text-xs text-[#929EAD]">
                  {phaseHint}
                </p>
              </div>
            </div>
            <Badge variant="green">Fase 1 Aktif</Badge>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {workspace.members.map((member) => (
              <div
                key={member.user_id}
                className="rounded-xl bg-[#111821] border border-[#263241] p-4 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#1B2632] text-[#22C58B]">
                    <Users className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#F3F6FA] truncate">
                      {member.display_name}
                      {member.user_id === workspace.currentUserMember.user_id
                        ? ' (Anda)'
                        : ''}
                    </p>
                    <p className="text-xs text-[#929EAD] capitalize">
                      Role: {member.role}
                    </p>
                  </div>
                </div>
                <Badge variant={member.role === 'owner' ? 'green' : 'neutral'}>
                  {member.role}
                </Badge>
              </div>
            ))}
          </div>

          <div className="rounded-xl bg-[#111821] border border-[#263241] p-4 flex items-start gap-2.5 text-xs text-[#929EAD]">
            <ShieldCheck className="h-4 w-4 text-[#22C58B] shrink-0 mt-0.5" />
            <span>
              Autentikasi, profil, workspace berkapasitas 2 anggota, dan sistem
              undangan terenkripsi hash sudah aktif. Modul Expense Management
              akan dibangun pada Fase 2, diikuti Net Balance Engine (Fase 3),
              Settlement (Fase 4), dan Monthly Reports (Fase 5).
            </span>
          </div>
        </Card>
      </div>
    </AppShell>
  );
}
