import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { format } from 'date-fns';
import {
  Check,
  Copy,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  UserCheck,
  UserPlus,
  UserX,
  Users,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { Badge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/emptyState';
import { ROLE_LABELS } from '@/config/navigation';
import { apiRequest } from '@/lib/api';
import { invalidateAdminSummary } from '@/lib/adminSummary';
import type { UserProfile, UserRole } from '@/types';

const ROLES: UserRole[] = ['admin', 'manager', 'technician', 'it_support', 'employee'];

const ROLE_BADGE_TONE: Record<UserRole, 'indigo' | 'blue' | 'amber' | 'emerald' | 'neutral'> = {
  admin: 'indigo',
  manager: 'blue',
  technician: 'amber',
  it_support: 'emerald',
  employee: 'neutral',
};

interface AdminUsersPageProps {
  accessToken: string;
  currentUserId: string;
}

interface OneTimeSecretBanner {
  username: string;
  fullName: string;
  temporaryPassword: string;
  action: 'created' | 'reset';
}

export function AdminUsersPage({ accessToken, currentUserId }: AdminUsersPageProps) {
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | UserRole>('all');

  // One-time temporary password display (shown only right after create/reset)
  const [oneTimeSecret, setOneTimeSecret] = useState<OneTimeSecretBanner | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);

  // Create modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    username: '',
    fullName: '',
    role: 'employee' as UserRole,
    password: '',
  });
  const [managedRole, setManagedRole] = useState<'it_support' | 'technician' | ''>('');
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [createSubmitting, setCreateSubmitting] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Edit modal state
  const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
  const [editForm, setEditForm] = useState({
    username: '',
    fullName: '',
    role: 'employee' as UserRole,
    isActive: true,
    password: '',
  });
  const [editSubmitting, setEditSubmitting] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editManagedRole, setEditManagedRole] = useState<'it_support' | 'technician' | ''>('');
  const [editSelectedMemberIds, setEditSelectedMemberIds] = useState<string[]>([]);
  const [editExistingAssignments, setEditExistingAssignments] = useState<
    Array<{ assignmentId: string; memberId: string }>
  >([]);
  const [editTeamLoading, setEditTeamLoading] = useState(false);

  // Reset password modal state
  const [resetTarget, setResetTarget] = useState<UserProfile | null>(null);
  const [resetSubmitting, setResetSubmitting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  // Status toggle confirmation state
  const [statusTarget, setStatusTarget] = useState<UserProfile | null>(null);
  const [statusSubmitting, setStatusSubmitting] = useState(false);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<{ users: UserProfile[] }>('/api/admin/users', {
        token: accessToken,
      });
      setUsers(data.users);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load users');
    } finally {
      setLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const managedMemberOptions = useMemo(
    () =>
      managedRole
        ? users.filter((u) => u.is_active && u.role === managedRole)
        : [],
    [users, managedRole]
  );

  const editManagedMemberOptions = useMemo(
    () =>
      editManagedRole
        ? users.filter((u) => u.is_active && u.role === editManagedRole)
        : [],
    [users, editManagedRole]
  );

  const filteredUsers = useMemo(() => {
    const ROLE_ORDER: Record<UserRole, number> = {
      admin: 0,
      manager: 1,
      it_support: 2,
      technician: 3,
      employee: 4,
    };
    const q = search.trim().toLowerCase();
    return users
      .filter((u) => {
        if (roleFilter !== 'all' && u.role !== roleFilter) return false;
        if (!q) return true;
        return (
          u.username.toLowerCase().includes(q) ||
          u.full_name.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role]);
  }, [users, search, roleFilter]);

  const handleCopySecret = async () => {
    if (!oneTimeSecret) return;
    try {
      await navigator.clipboard.writeText(oneTimeSecret.temporaryPassword);
      setCopiedSecret(true);
      toast.success('Temporary password copied to clipboard');
      setTimeout(() => setCopiedSecret(false), 2000);
    } catch {
      toast.error('Clipboard copy unavailable — reveal and copy manually');
    }
  };

  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    if (createForm.role === 'manager') {
      if (!managedRole) {
        setCreateError('Please select who this Manager will manage.');
        return;
      }
      if (selectedMemberIds.length === 0) {
        setCreateError('Please select at least one staff member to assign.');
        return;
      }
    }
    setCreateSubmitting(true);
    try {
      const res = await apiRequest<{ user: UserProfile; temporaryPassword: string }>(
        '/api/admin/users',
        {
          method: 'POST',
          token: accessToken,
          body: {
            username: createForm.username.trim().toLowerCase(),
            fullName: createForm.fullName.trim(),
            role: createForm.role,
            ...(createForm.password ? { password: createForm.password } : {}),
          },
        }
      );

      if (createForm.role === 'manager' && selectedMemberIds.length > 0) {
        await Promise.all(
          selectedMemberIds.map((memberId) =>
            apiRequest('/api/admin/teams/assign', {
              method: 'POST',
              token: accessToken,
              body: { managerId: res.user.id, memberId },
            })
          )
        );
      }

      setUsers((prev) => [res.user, ...prev]);
      invalidateAdminSummary();
      setCreateOpen(false);
      setCreateForm({
        username: '',
        fullName: '',
        role: 'employee',
        password: '',
      });
      setManagedRole('');
      setSelectedMemberIds([]);
      toast.success(`User @${res.user.username} created`);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Failed to create user');
    } finally {
      setCreateSubmitting(false);
    }
  };

  const openEditModal = (target: UserProfile) => {
    setEditingUser(target);
    setEditForm({
      username: target.username,
      fullName: target.full_name,
      role: target.role,
      isActive: target.is_active,
      password: '',
    });
    setEditError(null);
    setEditManagedRole('');
    setEditSelectedMemberIds([]);
    setEditExistingAssignments([]);

    if (target.role === 'manager') {
      setEditTeamLoading(true);
      void apiRequest<{
        teams: Array<{
          manager: UserProfile;
          members: Array<{ id: string; member: UserProfile }>;
        }>;
      }>('/api/admin/teams', { token: accessToken })
        .then((data) => {
          const team = data.teams.find((t) => t.manager.id === target.id);
          if (team && team.members.length > 0) {
            const assignments = team.members.map((m) => ({
              assignmentId: m.id,
              memberId: m.member.id,
            }));
            setEditExistingAssignments(assignments);
            setEditSelectedMemberIds(assignments.map((a) => a.memberId));
            const firstRole = team.members[0].member.role;
            if (firstRole === 'it_support' || firstRole === 'technician') {
              setEditManagedRole(firstRole);
            }
          }
        })
        .catch(() => {
          // Ignore load error; admin can still select staff
        })
        .finally(() => {
          setEditTeamLoading(false);
        });
    }
  };

  const handleEditSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setEditError(null);
    if (editForm.role === 'manager') {
      if (!editManagedRole) {
        setEditError('Please select who this Manager will manage.');
        return;
      }
      if (editSelectedMemberIds.length === 0) {
        setEditError('Please select at least one staff member to assign.');
        return;
      }
    }
    setEditSubmitting(true);
    try {
      const res = await apiRequest<{ user: UserProfile }>(
        `/api/admin/users/${editingUser.id}`,
        {
          method: 'PUT',
          token: accessToken,
          body: {
            username: editForm.username.trim().toLowerCase(),
            fullName: editForm.fullName.trim(),
            role: editForm.role,
            isActive: editForm.isActive,
            ...(editForm.password ? { password: editForm.password } : {}),
          },
        }
      );

      if (editForm.role === 'manager') {
        const toRemove = editExistingAssignments.filter(
          (a) => !editSelectedMemberIds.includes(a.memberId)
        );
        const existingIds = new Set(editExistingAssignments.map((a) => a.memberId));
        const toAdd = editSelectedMemberIds.filter((id) => !existingIds.has(id));

        await Promise.all([
          ...toRemove.map((a) =>
            apiRequest(`/api/admin/teams/assign/${a.assignmentId}`, {
              method: 'DELETE',
              token: accessToken,
            })
          ),
          ...toAdd.map((memberId) =>
            apiRequest('/api/admin/teams/assign', {
              method: 'POST',
              token: accessToken,
              body: { managerId: res.user.id, memberId },
            })
          ),
        ]);
      } else if (editingUser.role === 'manager' && editExistingAssignments.length > 0) {
        await Promise.all(
          editExistingAssignments.map((a) =>
            apiRequest(`/api/admin/teams/assign/${a.assignmentId}`, {
              method: 'DELETE',
              token: accessToken,
            })
          )
        );
      }

      setUsers((prev) => prev.map((u) => (u.id === res.user.id ? res.user : u)));
      invalidateAdminSummary();
      setEditingUser(null);
      toast.success(`Updated @${res.user.username}`);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to update user');
    } finally {
      setEditSubmitting(false);
    }
  };

  const handleResetPasswordSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setResetError(null);
    setResetSubmitting(true);
    try {
      const res = await apiRequest<{ user: UserProfile; temporaryPassword: string }>(
        `/api/admin/users/${resetTarget.id}/reset-password`,
        {
          method: 'POST',
          token: accessToken,
          body: {},
        }
      );
      setUsers((prev) => prev.map((u) => (u.id === res.user.id ? res.user : u)));
      setOneTimeSecret({
        username: res.user.username,
        fullName: res.user.full_name,
        temporaryPassword: res.temporaryPassword,
        action: 'reset',
      });
      setResetTarget(null);
      toast.success(`Password reset for @${res.user.username}`);
    } catch (err) {
      setResetError(err instanceof Error ? err.message : 'Failed to reset password');
    } finally {
      setResetSubmitting(false);
    }
  };

  const handleConfirmStatusToggle = async () => {
    if (!statusTarget) return;
    setStatusSubmitting(true);
    try {
      const nextStatus = !statusTarget.is_active;
      const res = await apiRequest<{ user: UserProfile }>(
        `/api/admin/users/${statusTarget.id}/status`,
        {
          method: 'PATCH',
          token: accessToken,
          body: { isActive: nextStatus },
        }
      );
      setUsers((prev) => prev.map((u) => (u.id === res.user.id ? res.user : u)));
      invalidateAdminSummary();
      toast.success(
        `@${res.user.username} ${res.user.is_active ? 'activated' : 'disabled'}`
      );
      setStatusTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to change status');
    } finally {
      setStatusSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* One-time temporary password banner */}
      {oneTimeSecret && (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-4 shadow-sm">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-emerald-700" />
                <h3 className="text-sm font-semibold text-emerald-950">
                  One-Time Temporary Password ({oneTimeSecret.action === 'created' ? 'New Account' : 'Password Reset'})
                </h3>
              </div>
              <p className="text-xs text-emerald-900">
                Share these credentials with <strong>{oneTimeSecret.fullName}</strong> (
                <code className="rounded bg-emerald-100 px-1 py-0.5 font-mono">
                  @{oneTimeSecret.username}
                </code>
                ). For security, passwords are hashed in Supabase Auth and cannot be viewed again once dismissed.
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <code className="rounded-lg border border-emerald-200 bg-white px-3 py-1.5 font-mono text-xs font-semibold text-slate-900">
                  {oneTimeSecret.temporaryPassword}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopySecret()}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
                >
                  {copiedSecret ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOneTimeSecret(null)}
              className="self-end rounded-lg p-1 text-emerald-700 hover:bg-emerald-100 sm:self-start"
              aria-label="Dismiss temporary password notice"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Header + Toolbar */}
      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              User Directory &amp; Credential Management
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Create accounts, edit usernames or roles, activate/disable access, and issue one-time password resets.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadUsers()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setCreateError(null);
                setCreateOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-700"
            >
              <UserPlus className="h-3.5 w-3.5" />
              <span>Create User</span>
            </button>
          </div>
        </CardHeader>

        <CardBody className="space-y-4">
          {/* Filters */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search username or name..."
                className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="role-filter" className="text-xs font-medium text-slate-600">
                Role:
              </label>
              <select
                id="role-filter"
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value as 'all' | UserRole)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none"
              >
                <option value="all">All Roles ({users.length})</option>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Table / States */}
          {error ? (
            <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
              {error}
            </div>
          ) : loading ? (
            <div className="py-12 text-center text-xs text-slate-500">
              Loading users from Supabase...
            </div>
          ) : filteredUsers.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No matching users found"
              description="Adjust your search filter or create a new user account."
            />
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3">User</th>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Password</th>
                    <th className="px-4 py-3">Created</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {filteredUsers.map((u) => {
                    const isSelf = u.id === currentUserId;
                    return (
                      <tr key={u.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900">{u.full_name}</div>
                          <div className="font-mono text-[11px] text-slate-500">
                            @{u.username}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <Badge tone={ROLE_BADGE_TONE[u.role]}>
                            {ROLE_LABELS[u.role]}
                          </Badge>
                        </td>
                        <td className="px-4 py-3">
                          {u.is_active ? (
                            <Badge tone="emerald">Active</Badge>
                          ) : (
                            <Badge tone="rose">Disabled</Badge>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {u.visible_password ? (
                            <code className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-800">
                              {u.visible_password}
                            </code>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-slate-500">
                          {format(new Date(u.created_at), 'PP')}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditModal(u)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                              title="Edit user details"
                            >
                              <Pencil className="h-3 w-3" />
                              <span>Edit</span>
                            </button>
                            {u.role !== 'admin' && <button
                              type="button"
                              onClick={() => {
                                setResetTarget(u);
                                setResetError(null);
                              }}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-50"
                              title="Reset password"
                            >
                              <KeyRound className="h-3 w-3" />
                              <span>Reset PW</span>
                            </button>}
                            <button
                              type="button"
                              disabled={isSelf}
                              onClick={() => setStatusTarget(u)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                              title={
                                isSelf
                                  ? 'Cannot disable your own account'
                                  : u.is_active
                                    ? 'Disable account'
                                    : 'Activate account'
                              }
                            >
                              {u.is_active ? (
                                <>
                                  <UserX className="h-3 w-3 text-rose-600" />
                                  <span>Disable</span>
                                </>
                              ) : (
                                <>
                                  <UserCheck className="h-3 w-3 text-emerald-600" />
                                  <span>Activate</span>
                                </>
                              )}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>

      {/* Create User Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <div className="flex items-center gap-2">
                <Plus className="h-4 w-4 text-blue-600" />
                <h3 className="text-sm font-semibold text-slate-900">Create New User</h3>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleCreateSubmit(e)} className="space-y-3.5 p-5">
              {createError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                  {createError}
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Username
                </label>
                <input
                  type="text"
                  required
                  value={createForm.username}
                  onChange={(e) =>
                    setCreateForm((f) => ({ ...f, username: e.target.value }))
                  }
                  placeholder="e.g. jane.smith"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  3–32 chars (letters, numbers, ., _, -). Used for login.
                </p>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={createForm.fullName}
                  onChange={(e) =>
                    setCreateForm((f) => ({ ...f, fullName: e.target.value }))
                  }
                  placeholder="Jane Smith"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Role</label>
                <select
                  value={createForm.role}
                  onChange={(e) => {
                    const nextRole = e.target.value as UserRole;
                    setCreateForm((f) => ({ ...f, role: nextRole }));
                    if (nextRole !== 'manager') {
                      setManagedRole('');
                      setSelectedMemberIds([]);
                    }
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                >
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </select>
              </div>
              {createForm.role === 'manager' && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Who will Manager manage?
                    </label>
                    <select
                      required
                      value={managedRole}
                      onChange={(e) => {
                        setManagedRole(
                          e.target.value as 'it_support' | 'technician' | ''
                        );
                        setSelectedMemberIds([]);
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                    >
                      <option value="">Select role...</option>
                      <option value="it_support">IT Support</option>
                      <option value="technician">Technician</option>
                    </select>
                  </div>
                  {managedRole !== '' && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Assign {ROLE_LABELS[managedRole]} Staff
                      </label>
                      <div className="mt-1 max-h-36 overflow-y-auto rounded-lg border border-slate-300 bg-white divide-y divide-slate-100">
                        {managedMemberOptions.length === 0 ? (
                          <div className="px-3 py-2 text-xs text-slate-500">
                            No active {ROLE_LABELS[managedRole]} staff available
                          </div>
                        ) : (
                          managedMemberOptions.map((member) => {
                            const isSelected = selectedMemberIds.includes(member.id);
                            return (
                              <button
                                key={member.id}
                                type="button"
                                onClick={() =>
                                  setSelectedMemberIds((prev) =>
                                    prev.includes(member.id)
                                      ? prev.filter((id) => id !== member.id)
                                      : [...prev, member.id]
                                  )
                                }
                                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-slate-800 hover:bg-slate-50"
                              >
                                <span
                                  className={`h-4 w-4 shrink-0 rounded border transition-colors ${
                                    isSelected
                                      ? 'border-blue-600 bg-blue-600'
                                      : 'border-slate-300 bg-white'
                                  }`}
                                />
                                <span>
                                  {member.full_name} (@{member.username})
                                </span>
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Password <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <input
                  type="text"
                  autoComplete="new-password"
                  value={createForm.password}
                  onChange={(e) => setCreateForm((f) => ({ ...f, password: e.target.value }))}
                  placeholder="Leave blank to auto-generate"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
              <p className="text-xs text-slate-500">
                Enter a password (min 8 chars with upper, lower, number, symbol) or leave blank to auto-generate one.
              </p>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createSubmitting}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  {createSubmitting ? 'Creating...' : 'Create User'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit User Modal */}
      {editingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h3 className="text-sm font-semibold text-slate-900">
                Edit User (@{editingUser.username})
              </h3>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleEditSubmit(e)} className="space-y-3.5 p-5">
              {editError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                  {editError}
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Username
                </label>
                <input
                  type="text"
                  required
                  value={editForm.username}
                  onChange={(e) =>
                    setEditForm((f) => ({ ...f, username: e.target.value }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={editForm.fullName}
                  onChange={(e) =>
                    setEditForm((f) => ({ ...f, fullName: e.target.value }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Role</label>
                <select
                  value={editForm.role}
                  onChange={(e) => {
                    const nextRole = e.target.value as UserRole;
                    setEditForm((f) => ({ ...f, role: nextRole }));
                    if (nextRole !== 'manager') {
                      setEditManagedRole('');
                      setEditSelectedMemberIds([]);
                    }
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                >
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </select>
              </div>
              {editForm.role === 'manager' && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Who will Manager manage?
                    </label>
                    <select
                      required
                      disabled={editTeamLoading}
                      value={editManagedRole}
                      onChange={(e) => {
                        setEditManagedRole(
                          e.target.value as 'it_support' | 'technician' | ''
                        );
                        setEditSelectedMemberIds([]);
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none disabled:opacity-60"
                    >
                      <option value="">
                        {editTeamLoading ? 'Loading current team...' : 'Select role...'}
                      </option>
                      <option value="it_support">IT Support</option>
                      <option value="technician">Technician</option>
                    </select>
                  </div>
                  {editManagedRole !== '' && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Assign {ROLE_LABELS[editManagedRole]} Staff
                      </label>
                      <div className="mt-1 max-h-36 overflow-y-auto rounded-lg border border-slate-300 bg-white divide-y divide-slate-100">
                        {editManagedMemberOptions.length === 0 ? (
                          <div className="px-3 py-2 text-xs text-slate-500">
                            No active {ROLE_LABELS[editManagedRole]} staff available
                          </div>
                        ) : (
                          editManagedMemberOptions.map((member) => {
                            const isSelected = editSelectedMemberIds.includes(member.id);
                            return (
                              <button
                                key={member.id}
                                type="button"
                                onClick={() =>
                                  setEditSelectedMemberIds((prev) =>
                                    prev.includes(member.id)
                                      ? prev.filter((id) => id !== member.id)
                                      : [...prev, member.id]
                                  )
                                }
                                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-slate-800 hover:bg-slate-50"
                              >
                                <span
                                  className={`h-4 w-4 shrink-0 rounded border transition-colors ${
                                    isSelected
                                      ? 'border-blue-600 bg-blue-600'
                                      : 'border-slate-300 bg-white'
                                  }`}
                                />
                                <span>
                                  {member.full_name} (@{member.username})
                                </span>
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}
              {editingUser.role !== 'admin' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    New Password <span className="font-normal text-slate-400">(optional)</span>
                  </label>
                  <input
                    type="text"
                    autoComplete="new-password"
                    value={editForm.password}
                    onChange={(e) =>
                      setEditForm((f) => ({ ...f, password: e.target.value }))
                    }
                    placeholder="Leave blank to keep current password"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
              )}
              <div className="flex items-center gap-2 pt-1">
                <input
                  id="edit-active"
                  type="checkbox"
                  disabled={editingUser.id === currentUserId}
                  checked={editForm.isActive}
                  onChange={(e) =>
                    setEditForm((f) => ({ ...f, isActive: e.target.checked }))
                  }
                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                />
                <label htmlFor="edit-active" className="text-xs font-medium text-slate-700">
                  Account Active
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={editSubmitting}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  {editSubmitting ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reset Password Modal */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-blue-600" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Reset Password for @{resetTarget.username}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => void handleResetPasswordSubmit(e)}
              className="space-y-4 p-5"
            >
              {resetError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                  {resetError}
                </div>
              )}
              <p className="text-xs leading-relaxed text-slate-600">
                Assign a system-generated temporary password to <strong>{resetTarget.full_name}</strong>.
                It will be shown once and the user must change it before continuing.
              </p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={resetSubmitting}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  {resetSubmitting ? 'Resetting...' : 'Reset Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Status Toggle Confirmation Dialog */}
      {statusTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-xl">
            <div className="flex items-start gap-3">
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {statusTarget.is_active ? 'Disable' : 'Activate'} User Account?
                </h3>
                <p className="mt-1 text-xs text-slate-600">
                  Are you sure you want to{' '}
                  {statusTarget.is_active ? 'disable' : 're-activate'}{' '}
                  <strong>@{statusTarget.username}</strong> ({statusTarget.full_name})?
                </p>
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setStatusTarget(null)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={statusSubmitting}
                onClick={() => void handleConfirmStatusToggle()}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold text-white disabled:opacity-60 ${
                  statusTarget.is_active
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                {statusSubmitting
                  ? 'Updating...'
                  : statusTarget.is_active
                    ? 'Disable Account'
                    : 'Activate Account'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
