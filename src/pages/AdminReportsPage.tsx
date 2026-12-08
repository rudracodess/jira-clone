import { useCallback, useEffect, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import { ROLE_LABELS } from '@/config/navigation';
import { Badge } from '@/components/ui/Badge';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { getAdminSummary } from '@/lib/adminSummary';
import { apiRequest } from '@/lib/api';
import type { OrganizationSummary, UserRole } from '@/types';

interface AdminReportsPageProps { accessToken: string }
const ROLES: UserRole[] = ['admin', 'manager', 'technician', 'it_support', 'employee'];

export function AdminReportsPage({ accessToken }: AdminReportsPageProps) {
  const [report, setReport] = useState<OrganizationSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ticketStats, setTicketStats] = useState<Record<string, number> | null>(null);
  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const [staffing, tickets] = await Promise.all([
        getAdminSummary(accessToken),
        apiRequest<{ticketStats: Record<string, number>}>('/api/admin/reports/tickets', { token: accessToken }),
      ]);
      setReport(staffing);
      setTicketStats(tickets.ticketStats);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load staffing report');
    } finally { setLoading(false); }
  }, [accessToken]);
  useEffect(() => { void load(); }, [load]);

  const exportReport = () => {
    if (!report) return;
    const workbook = XLSX.utils.book_new();
    const userRows = ROLES.map((role) => ({
      Role: ROLE_LABELS[role], Total: report.countsByRole[role].total,
      Active: report.countsByRole[role].active, Inactive: report.countsByRole[role].inactive,
    }));
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(userRows), 'Users by role');
    if (ticketStats) {
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet([
        { Metric: 'Total complaints', Count: ticketStats.total },
        { Metric: 'Open', Count: ticketStats.open },
        { Metric: 'In progress', Count: ticketStats.in_progress },
        { Metric: 'Resolved', Count: ticketStats.resolved },
        { Metric: 'Closed', Count: ticketStats.closed },
        { Metric: 'Hardware', Count: ticketStats.hardware },
        { Metric: 'Software', Count: ticketStats.software },
      ]), 'Complaint operations');
    }
    const teamRows = report.teams.map(({ manager, staffCounts }) => ({
      Manager: manager.full_name, Username: manager.username, Email: manager.email,
      Active: manager.is_active ? 'Yes' : 'No', Employees: staffCounts.employee,
      Technicians: staffCounts.technician, 'IT Support': staffCounts.it_support, Total: staffCounts.total,
    }));
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(teamRows), 'Team staffing');
    const assignmentRows = report.assignmentSummaries.map(({ manager, member, created_at }) => ({
      Manager: manager.full_name, 'Manager username': manager.username,
      'Staff member': member.full_name, 'Staff username': member.username,
      Email: member.email, Role: ROLE_LABELS[member.role],
      'Account status': member.is_active ? 'Active' : 'Inactive',
      'Assigned at': created_at,
    }));
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(assignmentRows), 'Assignments');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet([
      { Role: 'Employee', 'Unassigned active users': report.unassignedByRole.employee },
      { Role: 'Technician', 'Unassigned active users': report.unassignedByRole.technician },
      { Role: 'IT Support', 'Unassigned active users': report.unassignedByRole.it_support },
    ]), 'Unassigned staff');
    XLSX.writeFile(workbook, 'servicedesk-staffing-report.xlsx');
    toast.success('Staffing report exported');
  };

  return <div className="mx-auto max-w-6xl space-y-6">
    <div className="flex items-center justify-between gap-3"><div><h2 className="text-lg font-semibold text-slate-900">Reports</h2><p className="mt-1 text-sm text-slate-500">Organization staffing and Manager team summaries.</p></div><div className="flex gap-2"><button onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold"><RefreshCw className="h-3.5 w-3.5"/>Refresh</button><button onClick={exportReport} disabled={!report} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"><Download className="h-3.5 w-3.5"/>Export Excel</button></div></div>
    {error && <Card><CardBody><p role="alert" className="text-sm text-rose-700">{error}</p></CardBody></Card>}
    {loading && !report && <p className="text-sm text-slate-500">Loading staffing report…</p>}
    {report && <>
      <Card><CardHeader><h3 className="text-sm font-semibold">Complaint operations</h3><p className="text-xs text-slate-500">Live status and category totals.</p></CardHeader><CardBody className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">{[['Total','total'],['Open','open'],['In progress','in_progress'],['Resolved','resolved'],['Closed','closed'],['Hardware','hardware'],['Software','software']].map(([label,key])=><div key={key} className="rounded-lg border p-3"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 text-2xl font-semibold">{ticketStats?.[key] ?? '—'}</p></div>)}</CardBody></Card>
      <Card><CardHeader><h3 className="text-sm font-semibold">User statistics</h3></CardHeader><CardBody className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">{ROLES.map((role) => <div key={role} className="rounded-lg border p-3"><div className="flex justify-between"><span className="text-xs">{ROLE_LABELS[role]}</span><Badge tone="blue">{String(report.countsByRole[role].total)}</Badge></div><p className="mt-2 text-xs text-slate-500">{report.countsByRole[role].active} active · {report.countsByRole[role].inactive} inactive</p></div>)}</CardBody></Card>
      <Card><CardHeader><h3 className="text-sm font-semibold">Team-wise staffing</h3></CardHeader><CardBody><div className="overflow-x-auto"><table className="min-w-full text-left text-xs"><thead><tr className="border-b text-slate-500"><th className="p-2">Manager</th><th className="p-2">Employees</th><th className="p-2">Technicians</th><th className="p-2">IT Support</th><th className="p-2">Total</th></tr></thead><tbody>{report.teams.map((team) => <tr className="border-b" key={team.manager.id}><td className="p-2">{team.manager.full_name} (@{team.manager.username})</td><td className="p-2">{team.staffCounts.employee}</td><td className="p-2">{team.staffCounts.technician}</td><td className="p-2">{team.staffCounts.it_support}</td><td className="p-2 font-semibold">{team.staffCounts.total}</td></tr>)}</tbody></table>{report.teams.length === 0 && <p className="py-4 text-xs text-slate-500">No Manager teams are configured.</p>}</div></CardBody></Card>
      <Card><CardHeader><h3 className="text-sm font-semibold">Assignment summaries</h3><p className="mt-1 text-xs text-slate-500">Employee, Technician, and IT Support assignments by Manager.</p></CardHeader><CardBody><div className="overflow-x-auto"><table className="min-w-full text-left text-xs"><thead><tr className="border-b text-slate-500"><th className="p-2">Staff member</th><th className="p-2">Role</th><th className="p-2">Manager</th><th className="p-2">Account status</th></tr></thead><tbody>{report.assignmentSummaries.map(({ id, manager, member }) => <tr className="border-b" key={id}><td className="p-2">{member.full_name} (@{member.username})</td><td className="p-2">{ROLE_LABELS[member.role]}</td><td className="p-2">{manager.full_name}</td><td className="p-2">{member.is_active ? 'Active' : 'Inactive'}</td></tr>)}</tbody></table>{report.assignmentSummaries.length === 0 && <p className="py-4 text-xs text-slate-500">No staff assignments are configured.</p>}</div></CardBody></Card>
    </>}
  </div>;
}
