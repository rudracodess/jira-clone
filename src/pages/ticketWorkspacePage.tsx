import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { MessageSquare, RefreshCw, Send, TicketPlus } from 'lucide-react';
import toast from 'react-hot-toast';
import { Badge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/emptyState';
import { apiRequest } from '@/lib/api';
import type { UserProfile } from '@/types';

type Ticket = {
  id: string;
  ticket_number: number;
  requester_id: string;
  category: 'hardware' | 'software';
  subject: string;
  description: string;
  priority: string;
  status: string;
  assigned_to: string | null;
  created_at: string;
  ai_issue_type?: 'software' | 'hardware' | null;
  ai_problem_summary?: string | null;
  ai_suggested_solution?: string[] | null;
  ai_status?: 'pending' | 'completed' | 'failed';
  ai_overridden_by?: string | null;
};

type Activity = { id: string; kind: string; body: string; created_at: string };
type Staff = { id: string; full_name: string; role: string; is_active: boolean };
interface Props { user: UserProfile; token: string; view: string }

export function TicketWorkspacePage({ user, token, view }: Props) {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [activities, setActivities] = useState<Record<string, Activity[]>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [staffOptions, setStaffOptions] = useState<Staff[]>([]);

  const staff = user.role === 'technician' || user.role === 'it_support';
  const title = view === 'raise-complaint'
    ? 'Create a ticket'
    : view === 'queue'
      ? `${user.role === 'technician' ? 'Hardware' : 'Software'} queue`
      : user.role === 'employee'
        ? 'My complaints'
        : user.role === 'manager'
          ? 'Team complaints'
          : 'All complaints';

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const query = view === 'queue'
        ? '?view=queue'
        : user.role === 'employee'
          ? '?view=mine'
          : staff && view === 'my-tickets'
            ? '?view=assigned'
            : '';
      const response = await apiRequest<{ tickets: Ticket[] }>(`/api/tickets${query}`, { token });
      setTickets(response.tickets);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load complaints');
    } finally {
      setLoading(false);
    }
  }, [token, view, user.role, staff]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (user.role === 'admin') {
      void apiRequest<{ users: Staff[] }>('/api/admin/users', { token })
        .then(({ users }) => setStaffOptions(users.filter((item) => item.is_active
          && (item.role === 'technician' || item.role === 'it_support'))))
        .catch((e) => toast.error(e instanceof Error ? e.message : 'Could not load assignees'));
    } else if (user.role === 'manager') {
      void apiRequest<{ staff: Staff[] }>('/api/manager/staff', { token })
        .then(({ staff: team }) => setStaffOptions(team))
        .catch((e) => toast.error(e instanceof Error ? e.message : 'Could not load assignees'));
    }
  }, [token, user.role]);

  const loadActivity = async (id: string) => {
    setSelected(id);
    try {
      const result = await apiRequest<{ activity: Activity[] }>(`/api/tickets/${id}/activity`, { token });
      setActivities((old) => ({ ...old, [id]: result.activity }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not load activity');
    }
  };

  const create = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await apiRequest<{ ticket: Ticket }>('/api/tickets', {
        method: 'POST', token, body: { subject, description },
      });
      toast.success('Ticket created');
      setSubject('');
      setDescription('');
      await load();
      // Run Gemini AI triage in the background after saving
      if (res?.ticket?.id) {
        apiRequest(`/api/tickets/${res.ticket.id}/analyze`, { method: 'POST', token })
          .then(() => load())
          .catch(() => load());
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not submit complaint');
    } finally {
      setBusy(false);
    }
  };

  const action = async (path: string, method: 'POST' | 'PATCH', body?: unknown) => {
    setBusy(true);
    try {
      await apiRequest(path, { method, token, body });
      toast.success('Complaint updated');
      await load();
      if (selected) await loadActivity(selected);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not update complaint');
    } finally {
      setBusy(false);
    }
  };

  const addComment = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected || !comment.trim()) return;
    await action(`/api/tickets/${selected}/activity`, 'POST', { body: comment });
    setComment('');
  };

  const updateTicket = (id: string, body: unknown) =>
    action(user.role === 'manager' ? `/api/manager/tickets/${id}` : `/api/admin/tickets/${id}`, 'PATCH', body);
  const selectedTicket = tickets.find((ticket) => ticket.id === selected);
  const canCommentSelected = user.role === 'admin'
    || (user.role === 'employee' && selectedTicket?.requester_id === user.id)
    || (staff && selectedTicket?.assigned_to === user.id);
  const isForm = view === 'raise-complaint';

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
          <p className="mt-1 text-sm text-slate-500">
            {user.role === 'manager'
              ? 'Assign and monitor tickets for your assigned support staff.'
              : 'Track requests, update progress, and keep the conversation with each complaint.'}
          </p>
        </div>
        <button onClick={() => void load()} disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold">
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {isForm && <Card>
        <CardHeader><h3 className="text-sm font-semibold">Ticket details</h3></CardHeader>
        <CardBody><form className="grid gap-3 md:grid-cols-2" onSubmit={(e) => void create(e)}>
          <label className="text-xs font-medium text-slate-700 md:col-span-2">Subject
            <input required minLength={4} maxLength={160} value={subject} onChange={(e) => setSubject(e.target.value)} className="mt-1 block w-full rounded-lg border px-3 py-2" />
          </label>
          <label className="text-xs font-medium text-slate-700 md:col-span-2">What happened?
            <textarea required minLength={10} maxLength={10000} rows={4} value={description} onChange={(e) => setDescription(e.target.value)} className="mt-1 block w-full rounded-lg border px-3 py-2" />
          </label>
          <button disabled={busy} className="inline-flex w-fit items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">
            <TicketPlus className="h-4 w-4" /> Create ticket
          </button>
        </form></CardBody>
      </Card>}

      {error && <Card><CardBody>
        <p role="alert" className="text-sm text-rose-700">{error}</p>
        <button onClick={() => void load()} className="mt-2 text-xs text-blue-700">Try again</button>
      </CardBody></Card>}

      {loading ? <p className="text-sm text-slate-500">Loading complaints…</p>
        : tickets.length === 0 ? <Card><CardBody>
          <EmptyState icon={MessageSquare} title="No complaints to show"
            description={view === 'queue' ? 'New requests in your category will appear here.' : 'Your complaints and updates will appear here.'} />
        </CardBody></Card>
          : <div className="grid gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(320px,.8fr)]">
            <div className="space-y-3">
              {tickets.map((ticket) => <TicketCard
                key={ticket.id} ticket={ticket} user={user} staff={staff} busy={busy}
                selected={selected === ticket.id} staffOptions={staffOptions}
                onSelect={() => void loadActivity(ticket.id)}
                onAction={(path, method, body) => void action(path, method, body)}
                onAdminUpdate={(body) => void updateTicket(ticket.id, body)}
              />)}
            </div>
            <Card>
              <CardHeader><h3 className="text-sm font-semibold">Complaint activity</h3></CardHeader>
              <CardBody className="space-y-4">
                {!selected ? <p className="text-xs text-slate-500">
                  {user.role === 'manager'
                    ? 'Select a complaint to review its activity.'
                    : 'Select a complaint to view its history and add a comment.'}
                </p> : <>
                  <div className="max-h-[28rem] space-y-3 overflow-y-auto">
                    {(activities[selected] ?? []).map((item) => <div key={item.id} className="rounded-lg bg-slate-50 p-3">
                      <div className="flex justify-between text-[11px] text-slate-500">
                        <span className="font-semibold capitalize">{item.kind}</span>
                        <span>{new Date(item.created_at).toLocaleString()}</span>
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-xs text-slate-700">{item.body}</p>
                    </div>)}
                    {!activities[selected]?.length && <p className="text-xs text-slate-500">No activity recorded yet.</p>}
                  </div>
                  {canCommentSelected && <form onSubmit={(e) => void addComment(e)} className="flex gap-2">
                    <input value={comment} onChange={(e) => setComment(e.target.value)} maxLength={5000}
                      placeholder="Add a comment or relevant detail" className="min-w-0 flex-1 rounded-lg border px-3 py-2 text-xs" />
                    <button disabled={busy || !comment.trim()} className="rounded-lg bg-blue-600 p-2 text-white disabled:opacity-50" aria-label="Add comment">
                      <Send className="h-4 w-4" />
                    </button>
                  </form>}
                  {staff && selectedTicket?.assigned_to !== user.id && <p className="text-xs text-slate-500">Only assigned staff can comment on this ticket.</p>}
                </>}
              </CardBody>
            </Card>
          </div>}
    </div>
  );
}

interface TicketCardProps {
  ticket: Ticket;
  user: UserProfile;
  staff: boolean;
  busy: boolean;
  selected: boolean;
  staffOptions: Staff[];
  onSelect: () => void;
  onAction: (path: string, method: 'POST' | 'PATCH', body?: unknown) => void;
  onAdminUpdate: (body: unknown) => void;
}

const formatLabel = (value: string) =>
  value.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

function TicketCard({ ticket, user, staff, busy, selected, staffOptions, onSelect, onAction, onAdminUpdate }: TicketCardProps) {
  const updateStatus = (status: string, remark?: string) =>
    onAction(`/api/tickets/${ticket.id}/status`, 'PATCH', { status, remark });
  const relevantStaff = staffOptions.filter((person) => person.role === (ticket.category === 'hardware' ? 'technician' : 'it_support'));

  return <div className={`w-full rounded-xl border bg-white p-4 text-left hover:border-blue-300 ${selected ? 'border-blue-500 ring-2 ring-blue-100' : 'border-slate-200'}`}>
    <button type="button" onClick={onSelect} className="w-full text-left">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-xs font-semibold text-slate-500">#{ticket.ticket_number} · {formatLabel(ticket.category)}</span>
      <span className="flex flex-wrap gap-1.5">
        {ticket.ai_issue_type && (
          <Badge tone={ticket.ai_issue_type === 'hardware' ? 'amber' : 'blue'}>
            {ticket.ai_issue_type === 'hardware' ? 'Hardware' : 'Software'}
          </Badge>
        )}
        <Badge tone={ticket.status === 'resolved' || ticket.status === 'closed' ? 'emerald' : ticket.status === 'in_progress' ? 'blue' : 'amber'}>{formatLabel(ticket.status)}</Badge>
        <Badge tone={ticket.priority === 'critical' || ticket.priority === 'high' ? 'rose' : 'neutral'}>{formatLabel(ticket.priority)}</Badge>
      </span>
    </div>
    <h3 className="mt-2 text-sm font-semibold text-slate-900">{ticket.subject}</h3>
    <p className="mt-1 line-clamp-2 text-xs text-slate-600">{ticket.description}</p>
    <p className="mt-2 text-[11px] text-slate-400">{new Date(ticket.created_at).toLocaleString()}</p>
    </button>
    {(ticket.ai_status === 'pending' || ticket.ai_status === 'failed' || ticket.ai_problem_summary || (ticket.ai_suggested_solution && ticket.ai_suggested_solution.length > 0)) && (
      <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-slate-700">AI Triage</span>
          {['it_support', 'technician', 'admin'].includes(user.role) && (
            <div className="flex items-center gap-2">
              <select
                aria-label="Override AI classification"
                value={ticket.ai_issue_type ?? ''}
                disabled={busy}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === 'software' || val === 'hardware') {
                    onAction(`/api/tickets/${ticket.id}/ai-type`, 'PATCH', { ai_issue_type: val });
                  }
                }}
                className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px]"
              >
                <option value="">AI Type...</option>
                <option value="software">Software</option>
                <option value="hardware">Hardware</option>
              </select>
              {ticket.ai_status !== 'completed' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onAction(`/api/tickets/${ticket.id}/analyze`, 'POST')}
                  className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  Retry AI
                </button>
              )}
            </div>
          )}
        </div>
        {ticket.ai_status === 'pending' && <p className="mt-1 text-slate-500">Analyzing issue...</p>}
        {ticket.ai_status === 'failed' && <p className="mt-1 text-rose-600">AI analysis unavailable.</p>}
        {user.role !== 'employee' && ticket.ai_problem_summary && (
          <p className="mt-1.5 text-slate-700">{ticket.ai_problem_summary}</p>
        )}
        {ticket.ai_suggested_solution && ticket.ai_suggested_solution.length > 0 && (
          <div className="mt-2">
            <p className="font-medium text-slate-700">Suggested Solution:</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-slate-600">
              {ticket.ai_suggested_solution.map((step, idx) => (
                <li key={idx}>{step}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    )}
    <div className="mt-3 flex flex-wrap gap-2">
      {staff && ticket.assigned_to === user.id && !['resolved', 'closed'].includes(ticket.status) && <>
        <button onClick={() => updateStatus('in_progress')} disabled={busy} className="rounded-md border px-3 py-1.5 text-xs">In progress</button>
        <button onClick={() => updateStatus('resolved')} disabled={busy} className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white">Resolve</button>
      </>}
      {staff && ticket.assigned_to === user.id && ticket.status === 'resolved' && <button onClick={() => updateStatus('closed')} disabled={busy} className="rounded-md border px-3 py-1.5 text-xs">Close ticket</button>}
      {user.role === 'employee' && ['resolved', 'closed'].includes(ticket.status) && <button onClick={() => updateStatus('open', 'Requester reopened this complaint')} disabled={busy} className="rounded-md border px-3 py-1.5 text-xs">Reopen</button>}
      {(user.role === 'admin' || user.role === 'manager') && <div className="flex flex-wrap gap-2">
        <select aria-label="Assign support staff" value={ticket.assigned_to ?? ''} onChange={(e) => onAdminUpdate({ assignedTo: e.target.value || null })} className="rounded-md border px-2 py-1.5 text-xs">
          <option value="">Unassigned</option>{relevantStaff.map((person) => <option key={person.id} value={person.id}>{person.full_name}</option>)}
        </select>
        <select aria-label="Complaint priority" value={ticket.priority} onChange={(e) => onAdminUpdate({ priority: e.target.value })} className="rounded-md border px-2 py-1.5 text-xs">
          {['low', 'medium', 'high', 'critical'].map((value) => <option key={value} value={value}>{formatLabel(value)}</option>)}
        </select>
        <select aria-label="Complaint status" value={ticket.status} onChange={(e) => onAdminUpdate({ status: e.target.value })} className="rounded-md border px-2 py-1.5 text-xs">
          {['open', 'in_progress', 'resolved', 'closed'].map((value) => <option key={value} value={value}>{formatLabel(value)}</option>)}
        </select>
      </div>}
    </div>
  </div>;
}
