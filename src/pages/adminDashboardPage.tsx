import { useCallback, useEffect, useState } from 'react';
import { Activity, RefreshCw, Users } from 'lucide-react';
import toast from 'react-hot-toast';
import { ROLE_LABELS } from '@/config/navigation';
import { Badge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/emptyState';
import { getAdminSummary } from '@/lib/adminSummary';
import { apiRequest } from '@/lib/api';
import type { OrganizationSummary, UserRole } from '@/types';

interface AdminDashboardPageProps {
  accessToken: string;
}

const ROLES: UserRole[] = ['admin', 'manager', 'technician', 'it_support', 'employee'];

export function AdminDashboardPage({ accessToken }: AdminDashboardPageProps) {
  const [dashboard, setDashboard] = useState<OrganizationSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ticketStats, setTicketStats] = useState<Record<string, number> | null>(null);

  const loadDashboard = useCallback(async (notify = false) => {
    setLoading(true);
    setError(null);
    try {
      const [summary, ticketReport] = await Promise.all([
        getAdminSummary(accessToken),
        apiRequest<{ticketStats: Record<string, number>}>('/api/admin/reports/tickets', { token: accessToken }),
      ]);
      setDashboard(summary);
      setTicketStats(ticketReport.ticketStats);
      if (notify) toast.success('Dashboard refreshed');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to load Admin Dashboard';
      setError(message);
      if (notify) toast.error(message);
    } finally {
      setLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  if (loading && !dashboard) {
    return (
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="animate-pulse text-sm font-medium text-slate-500">Loading organization statistics…</div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white" />
          ))}
        </div>
      </div>
    );
  }

  if (error && !dashboard) {
    return (
      <div className="mx-auto max-w-6xl">
        <Card>
          <CardBody className="space-y-3">
            <p role="alert" className="text-sm text-rose-700">{error}</p>
            <button
              type="button"
              onClick={() => void loadDashboard(true)}
              className="rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              Retry
            </button>
          </CardBody>
        </Card>
      </div>
    );
  }

  if (!dashboard) return null;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Organization overview</h2>
          <p className="mt-1 text-sm text-slate-500">Live account and team staffing counts from Supabase.</p>
        </div>
        <button
          type="button"
          onClick={() => void loadDashboard(true)}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">{error}</p>}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: 'Total users', value: dashboard.totals.users, tone: 'blue' as const },
          { label: 'Active users', value: dashboard.totals.activeUsers, tone: 'emerald' as const },
          { label: 'Inactive users', value: dashboard.totals.inactiveUsers, tone: 'rose' as const },
          { label: 'Managers', value: dashboard.totals.managers, tone: 'indigo' as const },
        ].map((item) => (
          <Card key={item.label}>
            <CardBody className="flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-slate-500">{item.label}</p>
                <p className="mt-1 text-3xl font-semibold tracking-tight text-slate-900">{item.value}</p>
              </div>
              <Badge tone={item.tone}>{item.label}</Badge>
            </CardBody>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: 'Total complaints', key: 'total' }, { label: 'Open', key: 'open' },
          { label: 'In progress', key: 'in_progress' }, { label: 'Resolved', key: 'resolved' },
        ].map((item) => <Card key={item.key}><CardBody><p className="text-xs font-medium text-slate-500">{item.label}</p><p className="mt-1 text-3xl font-semibold tracking-tight text-slate-900">{ticketStats?.[item.key] ?? '—'}</p></CardBody></Card>)}
      </div>

      <Card>
        <CardHeader>
          <h3 className="text-sm font-semibold text-slate-900">Users by role</h3>
          <p className="mt-1 text-xs text-slate-500">Counts include active and inactive profiles.</p>
        </CardHeader>
        <CardBody>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {ROLES.map((role) => {
              const counts = dashboard.countsByRole[role];
              return (
                <div key={role} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800">{ROLE_LABELS[role]}</span>
                    <Badge tone="blue">{String(counts.total)}</Badge>
                  </div>
                  <div className="mt-3 flex justify-between text-xs text-slate-500">
                    <span>Active</span><span className="font-medium text-emerald-700">{counts.active}</span>
                  </div>
                  <div className="mt-1 flex justify-between text-xs text-slate-500">
                    <span>Inactive</span><span className="font-medium text-rose-700">{counts.inactive}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </CardBody>
      </Card>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(260px,1fr)]">
        <Card>
          <CardHeader>
            <h3 className="text-sm font-semibold text-slate-900">Team staffing overview</h3>
            <p className="mt-1 text-xs text-slate-500">Assignments grouped by Manager and staff role.</p>
          </CardHeader>
          <CardBody>
            {dashboard.teams.length === 0 ? (
              <EmptyState icon={Users} title="No Managers yet" description="Manager teams will appear here after Managers and staff assignments are created." />
            ) : (
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    <tr><th className="px-3 py-2.5">Manager</th><th className="px-3 py-2.5">Employees</th><th className="px-3 py-2.5">Technicians</th><th className="px-3 py-2.5">IT Support</th><th className="px-3 py-2.5">Total</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {dashboard.teams.map((team) => (
                      <tr key={team.manager.id}>
                        <td className="px-3 py-3">
                          <div className="font-semibold text-slate-900">{team.manager.full_name}</div>
                          <div className="text-slate-500">@{team.manager.username}</div>
                        </td>
                        <td className="px-3 py-3">{team.staffCounts.employee}</td>
                        <td className="px-3 py-3">{team.staffCounts.technician}</td>
                        <td className="px-3 py-3">{team.staffCounts.it_support}</td>
                        <td className="px-3 py-3 font-semibold">{team.staffCounts.total}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-blue-600" />
            <h3 className="text-sm font-semibold text-slate-900">Unassigned active staff</h3>
          </CardHeader>
          <CardBody className="space-y-3">
            {(['employee', 'technician', 'it_support'] as const).map((role) => (
              <div key={role} className="flex items-center justify-between rounded-lg border border-slate-100 px-3 py-2">
                <span className="text-xs text-slate-600">{ROLE_LABELS[role]}</span>
                <Badge tone="amber">{String(dashboard.unassignedByRole[role])}</Badge>
              </div>
            ))}
          </CardBody>
        </Card>
      </div>

    </div>
  );
}
