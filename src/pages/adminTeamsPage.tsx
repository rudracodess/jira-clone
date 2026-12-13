import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRightLeft, Network, RefreshCw, Search, UserMinus, UserPlus, Users } from 'lucide-react';
import toast from 'react-hot-toast';
import { ROLE_LABELS } from '@/config/navigation';
import { Badge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/emptyState';
import { apiRequest } from '@/lib/api';
import { getAdminSummary, invalidateAdminSummary } from '@/lib/adminSummary';
import type { ManagerTeamSummary, OrganizationMember, UserRole } from '@/types';

interface AdminTeamsPageProps {
  accessToken: string;
}

interface AdminTeamsResponse {
  managers: ManagerTeamSummary[];
  assignableStaff: OrganizationMember[];
  unassignedStaff: OrganizationMember[];
}

const STAFF_ROLES: UserRole[] = ['employee', 'technician', 'it_support'];

export function AdminTeamsPage({ accessToken }: AdminTeamsPageProps) {
  const [data, setData] = useState<AdminTeamsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [managerId, setManagerId] = useState('');
  const [memberId, setMemberId] = useState('');
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [reassignTargets, setReassignTargets] = useState<Record<string, string>>({});

  const loadTeams = useCallback(async (notify = false) => {
    setLoading(true);
    setError(null);
    try {
      const summary = await getAdminSummary(accessToken);
      const result: AdminTeamsResponse = {
        managers: summary.teams,
        assignableStaff: summary.assignableStaff,
        unassignedStaff: summary.unassignedStaff,
      };
      setData(result);
      setManagerId((current) => current || result.managers.find((team) => team.manager.is_active)?.manager.id || '');
      if (notify) toast.success('Teams refreshed');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to load Manager teams';
      setError(message);
      if (notify) toast.error(message);
    } finally {
      setLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    void loadTeams();
  }, [loadTeams]);

  const selectedTeam = data?.managers.find((team) => team.manager.id === managerId);
  const candidates = useMemo(() => {
    if (!data || !selectedTeam) return [];
    const alreadyOnSelectedTeam = new Set(selectedTeam.assignments.map((item) => item.member_id));
    const storedRole = localStorage.getItem(`manager_managed_role_${selectedTeam.manager.id}`);
    const teamRole =
      selectedTeam.assignments[0]?.member.role ??
      (storedRole === 'it_support' || storedRole === 'technician' ? storedRole : undefined);

    return data.assignableStaff.filter((staff) => {
      if (alreadyOnSelectedTeam.has(staff.id)) return false;
      if (teamRole && staff.role !== teamRole) return false;
      return STAFF_ROLES.includes(staff.role);
    });
  }, [data, selectedTeam]);

  useEffect(() => {
    if (!candidates.some((candidate) => candidate.id === memberId)) {
      setMemberId(candidates[0]?.id ?? '');
    }
  }, [candidates, memberId]);

  const filteredTeams = useMemo(() => {
    if (!data) return [];
    const query = search.trim().toLowerCase();
    if (!query) return data.managers;
    return data.managers.filter((team) =>
      team.manager.full_name.toLowerCase().includes(query) ||
      team.manager.username.toLowerCase().includes(query) ||
      team.assignments.some(({ member }) =>
        `${member.full_name} ${member.username} ${member.role}`.toLowerCase().includes(query)
      )
    );
  }, [data, search]);

  const submitAssignment = async () => {
    if (!managerId || !memberId) return;
    setSaving(true);
    try {
      await apiRequest('/api/admin/teams/assign', {
        method: 'POST',
        token: accessToken,
        body: { managerId, memberId },
      });
      invalidateAdminSummary();
      toast.success('Staff member assigned');
      await loadTeams();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to assign staff member');
    } finally {
      setSaving(false);
    }
  };

  const reassign = async (assignmentId: string) => {
    const nextManagerId = reassignTargets[assignmentId];
    if (!nextManagerId) return;
    setSaving(true);
    try {
      await apiRequest(`/api/admin/teams/assign/${assignmentId}`, {
        method: 'PATCH',
        token: accessToken,
        body: { managerId: nextManagerId },
      });
      invalidateAdminSummary();
      toast.success('Staff assignment moved');
      setReassignTargets((current) => {
        const next = { ...current };
        delete next[assignmentId];
        return next;
      });
      await loadTeams();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to reassign staff');
    } finally {
      setSaving(false);
    }
  };

  const removeAssignment = async (assignmentId: string) => {
    setSaving(true);
    try {
      await apiRequest(`/api/admin/teams/assign/${assignmentId}`, {
        method: 'DELETE',
        token: accessToken,
      });
      invalidateAdminSummary();
      toast.success('Staff assignment removed');
      await loadTeams();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to remove staff assignment');
    } finally {
      setSaving(false);
    }
  };

  if (loading && !data) {
    return <div className="mx-auto max-w-6xl animate-pulse text-sm font-medium text-slate-500">Loading Manager teams…</div>;
  }

  if (error && !data) {
    return (
      <Card><CardBody className="space-y-3">
        <p role="alert" className="text-sm text-rose-700">{error}</p>
        <button type="button" onClick={() => void loadTeams(true)} className="rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white">Retry</button>
      </CardBody></Card>
    );
  }

  if (!data) return null;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Team Management</h2>
          <p className="mt-1 text-sm text-slate-500">Assign active staff to Managers. Employees belong to one Manager; Technicians and IT Support may share teams.</p>
        </div>
        <button type="button" onClick={() => void loadTeams(true)} disabled={loading} className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 disabled:opacity-50">
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">{error}</p>}

      <Card>
        <CardHeader className="flex items-center gap-2">
          <UserPlus className="h-4 w-4 text-blue-600" />
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Assign staff</h3>
            <p className="mt-0.5 text-xs text-slate-500">Role, active status, duplicate, and Employee assignment rules are also enforced by the API and database.</p>
          </div>
        </CardHeader>
        <CardBody className="grid gap-3 md:grid-cols-[1fr_1.5fr_auto] md:items-end">
          <label className="block text-xs font-medium text-slate-600">
            Manager
            <select value={managerId} onChange={(event) => setManagerId(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800">
              <option value="">Select an active Manager</option>
              {data.managers.filter((team) => team.manager.is_active).map((team) => (
                <option key={team.manager.id} value={team.manager.id}>{team.manager.full_name} (@{team.manager.username})</option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-medium text-slate-600">
            Staff member
            <select value={memberId} onChange={(event) => setMemberId(event.target.value)} disabled={!managerId || candidates.length === 0} className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 disabled:bg-slate-50">
              {candidates.length === 0 ? <option value="">No eligible staff for this Manager</option> : candidates.map((staff) => (
                <option key={staff.id} value={staff.id}>{staff.full_name} — {ROLE_LABELS[staff.role]} (@{staff.username})</option>
              ))}
            </select>
          </label>
          <button type="button" onClick={() => void submitAssignment()} disabled={saving || !managerId || !memberId} className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
            <UserPlus className="h-3.5 w-3.5" /> Assign
          </button>
        </CardBody>
      </Card>

      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search Managers or staff…" className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm" />
      </div>

      {filteredTeams.length === 0 ? (
        <Card><CardBody><EmptyState icon={Network} title="No Managers found" description={search ? 'Try a different search.' : 'Create Manager accounts in User Management to start building teams.'} /></CardBody></Card>
      ) : filteredTeams.map((team) => (
        <Card key={team.manager.id}>
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-slate-900">{team.manager.full_name}</h3>
                <Badge tone={team.manager.is_active ? 'emerald' : 'rose'}>{team.manager.is_active ? 'Active' : 'Inactive'}</Badge>
              </div>
              <p className="mt-1 text-xs text-slate-500">@{team.manager.username}</p>
            </div>
            <div className="flex flex-wrap gap-2 text-xs">
              <Badge tone="blue">{`${team.staffCounts.total} staff`}</Badge>
              <Badge tone="neutral">{`${team.staffCounts.employee} employees`}</Badge>
              <Badge tone="neutral">{`${team.staffCounts.technician} technicians`}</Badge>
              <Badge tone="neutral">{`${team.staffCounts.it_support} IT Support`}</Badge>
            </div>
          </CardHeader>
          <CardBody>
            {team.assignments.length === 0 ? (
              <EmptyState icon={Users} title="No staff assigned" description="Use the assignment form above to add active Employees, Technicians, or IT Support staff." className="py-8" />
            ) : (
              <div className="divide-y divide-slate-100">
                {team.assignments
                  .filter(({ member }) => !search.trim() || `${member.full_name} ${member.username} ${ROLE_LABELS[member.role]}`.toLowerCase().includes(search.trim().toLowerCase()))
                  .map(({ id, member }) => {
                    const memberships = data.managers.reduce((count, candidateTeam) => count + candidateTeam.assignments.filter((assignment) => assignment.member_id === member.id).length, 0);
                    const targetManagers = data.managers.filter((candidateTeam) => candidateTeam.manager.is_active && candidateTeam.manager.id !== team.manager.id);
                    const targetId = reassignTargets[id] ?? '';
                    return (
                      <div key={id} className="flex flex-col gap-3 py-3 lg:flex-row lg:items-center lg:justify-between">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-medium text-slate-900">{member.full_name}</span>
                            <Badge tone="blue">{ROLE_LABELS[member.role]}</Badge>
                            <Badge tone={member.is_active ? 'emerald' : 'rose'}>{member.is_active ? 'Active' : 'Inactive'}</Badge>
                          </div>
                          <p className="mt-1 truncate text-xs text-slate-500">@{member.username}</p>
                          {(member.role === 'technician' || member.role === 'it_support') && memberships > 1 && <p className="mt-1 text-[11px] text-indigo-700">Assigned to {memberships} Managers</p>}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <select value={targetId} onChange={(event) => setReassignTargets((current) => ({ ...current, [id]: event.target.value }))} disabled={saving || !member.is_active || targetManagers.length === 0} className="min-w-44 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs disabled:bg-slate-50">
                            <option value="">Move to Manager…</option>
                            {targetManagers
                              .filter((candidateTeam) => {
                                const stored = localStorage.getItem(
                                  `manager_managed_role_${candidateTeam.manager.id}`
                                );
                                const targetRole =
                                  candidateTeam.assignments[0]?.member.role ??
                                  (stored === 'it_support' || stored === 'technician'
                                    ? stored
                                    : undefined);
                                return !targetRole || targetRole === member.role;
                              })
                              .map((candidateTeam) => <option key={candidateTeam.manager.id} value={candidateTeam.manager.id}>{candidateTeam.manager.full_name}</option>)}
                          </select>
                          <button type="button" onClick={() => void reassign(id)} disabled={saving || !targetId || !member.is_active} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                            <ArrowRightLeft className="h-3.5 w-3.5" /> Move
                          </button>
                          <button type="button" onClick={() => void removeAssignment(id)} disabled={saving} className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 px-3 py-2 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50">
                            <UserMinus className="h-3.5 w-3.5" /> Remove
                          </button>
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </CardBody>
        </Card>
      ))}

      <Card>
        <CardHeader>
          <h3 className="text-sm font-semibold text-slate-900">Unassigned staff</h3>
          <p className="mt-1 text-xs text-slate-500">Staff with no Manager assignment. Technicians and IT Support already on other teams remain assignable to additional Managers.</p>
        </CardHeader>
        <CardBody>
          {data.unassignedStaff.length === 0 ? (
            <p className="text-xs text-slate-500">Everyone currently has at least one Manager assignment.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {data.unassignedStaff.map((staff) => <Badge key={staff.id} tone={staff.is_active ? 'amber' : 'neutral'}>{`${staff.full_name} · ${ROLE_LABELS[staff.role]}${staff.is_active ? '' : ' · inactive'}`}</Badge>)}
            </div>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
