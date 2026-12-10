import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Users } from 'lucide-react';
import { ROLE_LABELS } from '@/config/navigation';
import { Badge } from '@/components/ui/Badge';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { apiRequest } from '@/lib/api';
import { getManagerTeam, invalidateManagerTeam, type ManagerTeamAssignment } from '@/lib/managerTeam';
import type { UserRole } from '@/types';

interface Props { accessToken: string; activeNavId: string }
const TEAM_ROLES: UserRole[] = ['technician', 'it_support', 'employee'];
type StaffWorkload = { id: string; full_name: string; role: string; total: number; open: number; inProgress: number; resolved: number };
type Workload = { total: number; open: number; inProgress: number; resolved: number; byStaff: StaffWorkload[] };

export function ManagerWorkspacePage({ accessToken, activeNavId }: Props) {
  const [team, setTeam] = useState<ManagerTeamAssignment[]>([]);
  const [workload, setWorkload] = useState<Workload>({ total: 0, open: 0, inProgress: 0, resolved: 0, byStaff: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async (refresh = false) => {
    setLoading(true); setError(null);
    try {
      if (refresh) invalidateManagerTeam();
      const [members, result] = await Promise.all([
        getManagerTeam(accessToken),
        apiRequest<{counts: Workload}>('/api/manager/summary', { token: accessToken }),
      ]);
      setTeam(members.filter(({ member }) => TEAM_ROLES.includes(member.role)));
      setWorkload({
        total: result.counts?.total ?? 0,
        open: result.counts?.open ?? 0,
        inProgress: result.counts?.inProgress ?? 0,
        resolved: result.counts?.resolved ?? 0,
        byStaff: result.counts?.byStaff ?? [],
      });
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to load your team and workload'); }
    finally { setLoading(false); }
  }, [accessToken]);
  useEffect(() => { void load(); }, [load]);
  const technicians = team.filter(({ member }) => member.role === 'technician');
  const support = team.filter(({ member }) => member.role === 'it_support');
  const employees = team.filter(({ member }) => member.role === 'employee');
  const title = activeNavId === 'team-members' ? 'Team Members' : activeNavId === 'performance' ? 'Team Performance' : 'Team Dashboard';
  return <div className="mx-auto max-w-6xl space-y-6">
    <div className="flex items-center justify-between gap-3"><div><h2 className="text-lg font-semibold text-slate-900">{title}</h2><p className="mt-1 text-sm text-slate-500">Staff and complaint activity for your assigned team.</p></div><button onClick={() => void load(true)} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold"><RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}/>Refresh</button></div>
    {error && <Card><CardBody><p role="alert" className="text-sm text-rose-700">{error}</p><button onClick={() => void load()} className="mt-3 rounded-lg bg-blue-600 px-3 py-2 text-xs text-white">Retry</button></CardBody></Card>}
    {loading && <p className="text-sm text-slate-500">Loading your team…</p>}
    {!loading && !error && <><div className="grid gap-4 sm:grid-cols-3 xl:grid-cols-6">{[
      ['Team members',team.length],['Technicians',technicians.length],['IT Support',support.length],['Open',workload.open],['In progress',workload.inProgress],['Resolved',workload.resolved],
    ].map(([label,value])=><Card key={label}><CardBody><p className="text-xs text-slate-500">{label}</p><p className="mt-1 text-3xl font-semibold">{value}</p></CardBody></Card>)}</div>
      {team.length === 0 ? <Card><CardBody><EmptyState icon={Users} title="No team members assigned" description="Assigned Technicians, IT Support, and Employees will appear here."/></CardBody></Card> : <div className="grid gap-5 lg:grid-cols-3">{[['Technicians',technicians],['IT Support',support],['Employees',employees]].map(([label,entries])=><Card key={label as string}><CardHeader><h3 className="text-sm font-semibold">{label as string}</h3></CardHeader><CardBody className="divide-y divide-slate-100">{(entries as ManagerTeamAssignment[]).map(({id,member})=><div key={id} className="flex items-center justify-between gap-3 py-3"><div><p className="text-sm font-medium">{member.full_name}</p><p className="text-xs text-slate-500">@{member.username} · {member.email}</p></div><Badge tone={member.is_active?'emerald':'rose'}>{member.is_active?ROLE_LABELS[member.role]:'Inactive'}</Badge></div>)}</CardBody></Card>)}</div>}
      <Card><CardHeader><h3 className="text-sm font-semibold">Workload by team member</h3><p className="text-xs text-slate-500">Counts include complaints currently assigned to your support staff.</p></CardHeader><CardBody><div className="overflow-x-auto"><table className="min-w-full text-left text-xs"><thead><tr className="border-b text-slate-500"><th className="p-2">Staff member</th><th className="p-2">Assigned</th><th className="p-2">Open</th><th className="p-2">In progress</th><th className="p-2">Resolved</th></tr></thead><tbody>{(workload.byStaff ?? []).map((person)=><tr className="border-b" key={person.id}><td className="p-2">{person.full_name} · {ROLE_LABELS[person.role as UserRole]}</td><td className="p-2">{person.total}</td><td className="p-2">{person.open}</td><td className="p-2">{person.inProgress}</td><td className="p-2">{person.resolved}</td></tr>)}</tbody></table>{!(workload.byStaff ?? []).length&&<p className="py-3 text-xs text-slate-500">No team workload yet.</p>}</div></CardBody></Card>
    </>}
  </div>;
}
