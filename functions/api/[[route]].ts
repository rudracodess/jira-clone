import { Hono, type MiddlewareHandler, type Context } from 'hono';
import { handle } from 'hono/cloudflare-pages';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export type UserRole =
  | 'admin'
  | 'manager'
  | 'technician'
  | 'it_support'
  | 'employee';

export interface Env {
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  GEMINI_API_KEY?: string;
}

export interface UserProfile {
  id: string;
  username: string;
  full_name: string;
  email: string;
  role: UserRole;
  is_active: boolean;
  password_changed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AppVariables {
  user: UserProfile;
  accessToken: string;
}

export interface AppContext {
  Bindings: Env;
  Variables: AppVariables;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
  };
}

export class MissingEnvError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MissingEnvError';
  }
}

const SERVER_AUTH_OPTIONS = {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
};

/**
 * Creates a privileged Supabase client using SUPABASE_SERVICE_ROLE_KEY.
 * BYPASSES RLS — reserve strictly for Supabase Auth Admin API operations
 * (e.g., createUser, verify JWT via auth.getUser, admin signOut, updateUserById).
 */
export function createAdminClient(env: Env): SupabaseClient {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new MissingEnvError(
      'Backend SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured in .dev.vars'
    );
  }

  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, SERVER_AUTH_OPTIONS);
}

/**
 * Creates a public (unauthenticated) Supabase client with SUPABASE_ANON_KEY
 * for password sign-in and refresh-token exchange.
 */
export function createPublicAuthClient(env: Env): SupabaseClient {
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
    throw new MissingEnvError(
      'Backend SUPABASE_URL and SUPABASE_ANON_KEY must be configured in .dev.vars'
    );
  }

  return createClient(
    env.SUPABASE_URL,
    env.SUPABASE_ANON_KEY,
    SERVER_AUTH_OPTIONS
  );
}

/**
 * Creates an RLS-enforced Supabase client scoped to the authenticated user's JWT.
 * Uses SUPABASE_ANON_KEY + Authorization Bearer token so PostgreSQL RLS policies execute.
 */
export function createUserClient(env: Env, accessToken: string): SupabaseClient {
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
    throw new MissingEnvError(
      'Backend SUPABASE_URL and SUPABASE_ANON_KEY must be configured in .dev.vars'
    );
  }

  return createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    ...SERVER_AUTH_OPTIONS,
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  });
}

export const ALLOWED_ROLES: readonly UserRole[] = [
  'admin',
  'manager',
  'technician',
  'it_support',
  'employee',
] as const;

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]{2,31}$/;
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidEmail(value: unknown): value is string {
  return typeof value === 'string' && EMAIL_REGEX.test(value.trim());
}

export function isValidUsername(value: unknown): value is string {
  return typeof value === 'string' && USERNAME_REGEX.test(value.trim());
}

export function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

export function isValidRole(value: unknown): value is UserRole {
  return typeof value === 'string' && (ALLOWED_ROLES as readonly string[]).includes(value);
}

export function validatePasswordStrength(password: unknown): string | null {
  if (typeof password !== 'string') {
    return 'Password must be a string';
  }
  if (password.length < 8) {
    return 'Password must be at least 8 characters long';
  }
  if (password.length > 128) {
    return 'Password must not exceed 128 characters';
  }
  return null;
}

export function generateTemporaryPassword(length = 14): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%^&*';
  const all = upper + lower + digits + symbols;

  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);

  const chars = [
    upper[bytes[0] % upper.length],
    lower[bytes[1] % lower.length],
    digits[bytes[2] % digits.length],
    symbols[bytes[3] % symbols.length],
  ];

  for (let i = 4; i < length; i++) {
    chars.push(all[bytes[i] % all.length]);
  }

  for (let i = chars.length - 1; i > 0; i--) {
    const j = bytes[i] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }

  return chars.join('');
}

export async function parseJsonBody<T extends Record<string, unknown>>(
  c: Context
): Promise<{ data: T | null; error: string | null }> {
  try {
    const body = await c.req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return { data: null, error: 'Request body must be a JSON object' };
    }
    return { data: body as T, error: null };
  } catch {
    return { data: null, error: 'Invalid or malformed JSON request body' };
  }
}

export function jsonError(
  c: Context,
  status: 400 | 401 | 403 | 404 | 409 | 500,
  code: string,
  message: string
) {
  return c.json({ error: { code, message } }, status);
}

export const PROFILE_SELECT =
  'id, username, full_name, email, role, is_active, password_changed_at, visible_password, created_at, updated_at';

export const ASSIGNABLE_STAFF_ROLES = ['technician', 'it_support'] as const;
type AssignableStaffRole = (typeof ASSIGNABLE_STAFF_ROLES)[number];

export function isAssignableStaffRole(role: UserRole): role is AssignableStaffRole {
  return (ASSIGNABLE_STAFF_ROLES as readonly UserRole[]).includes(role);
}

interface AssignableStaffProfile {
  id: string;
  username: string;
  full_name: string;
  email: string;
  role: UserRole;
  is_active: boolean;
  created_at: string;
}

interface TeamAssignment {
  id: string;
  manager_id: string;
  member_id: string;
  assigned_by: string | null;
  created_at: string;
}

export async function loadOrganizationSummary(userClient: SupabaseClient) {
  const [profilesResult, assignmentsResult] = await Promise.all([
    userClient
      .from('profiles')
      .select('id, username, full_name, email, role, is_active, created_at')
      .order('full_name', { ascending: true }),
    userClient
      .from('manager_staff_assignments')
      .select('id, manager_id, member_id, assigned_by, created_at')
      .order('created_at', { ascending: true }),
  ]);

  if (profilesResult.error) {
    return { data: null, error: 'Failed to load organization profiles' };
  }
  if (assignmentsResult.error) {
    return { data: null, error: 'Failed to load manager assignments' };
  }

  const profiles = (profilesResult.data ?? []) as AssignableStaffProfile[];
  const assignments = (assignmentsResult.data ?? []) as TeamAssignment[];
  const profileById = new Map(profiles.map((profile) => [profile.id, profile]));
  const countsByRole = Object.fromEntries(
    ALLOWED_ROLES.map((role) => [
      role,
      {
        total: profiles.filter((profile) => profile.role === role).length,
        active: profiles.filter((profile) => profile.role === role && profile.is_active).length,
        inactive: profiles.filter((profile) => profile.role === role && !profile.is_active).length,
      },
    ])
  ) as Record<UserRole, { total: number; active: number; inactive: number }>;

  const managerProfiles = profiles.filter((profile) => profile.role === 'manager');
  const teamByManager = new Map(
    managerProfiles.map((manager) => [
      manager.id,
      {
        manager,
        assignments: [] as Array<TeamAssignment & { member: AssignableStaffProfile }>,
        staffCounts: { employee: 0, technician: 0, it_support: 0, total: 0 },
      },
    ])
  );
  const assignedProfileIds = new Set<string>();
  const assignmentSummaries: Array<
    TeamAssignment & { manager: AssignableStaffProfile; member: AssignableStaffProfile }
  > = [];

  for (const assignment of assignments) {
    const manager = profileById.get(assignment.manager_id);
    const member = profileById.get(assignment.member_id);
    if (!manager || !member || manager.role !== 'manager') continue;

    const team = teamByManager.get(manager.id);
    if (!team || !isAssignableStaffRole(member.role)) continue;

    team.assignments.push({ ...assignment, member });
    team.staffCounts[member.role] += 1;
    team.staffCounts.total += 1;
    assignedProfileIds.add(member.id);
    assignmentSummaries.push({ ...assignment, manager, member });
  }

  const teams = Array.from(teamByManager.values());
  const unassignedStaff = profiles.filter(
    (profile) => isAssignableStaffRole(profile.role) && !assignedProfileIds.has(profile.id)
  );
  const unassignedByRole = Object.fromEntries(
    ASSIGNABLE_STAFF_ROLES.map((role) => [
      role,
      unassignedStaff.filter((profile) => profile.role === role).length,
    ])
  ) as Record<(typeof ASSIGNABLE_STAFF_ROLES)[number], number>;

  return {
    data: {
      totals: {
        users: profiles.length,
        activeUsers: profiles.filter((profile) => profile.is_active).length,
        inactiveUsers: profiles.filter((profile) => !profile.is_active).length,
        managers: managerProfiles.length,
      },
      countsByRole,
      unassignedByRole,
      teams,
      assignmentSummaries,
      unassignedStaff,
      assignableStaff: profiles.filter(
        (profile) => profile.is_active && isAssignableStaffRole(profile.role)
      ),
    },
    error: null,
  };
}

/**
 * Reusable auth guard: validates Bearer JWT via Supabase Auth and loads the
 * trusted user profile via an RLS-scoped client (never trusting frontend role claims).
 */
export const requireAuth: MiddlewareHandler<AppContext> = async (c, next) => {
  const authHeader = c.req.header('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return jsonError(c, 401, 'UNAUTHORIZED', 'Missing or invalid Authorization Bearer token');
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    return jsonError(c, 401, 'UNAUTHORIZED', 'Empty Bearer token');
  }

  const adminClient = createAdminClient(c.env);
  const {
    data: { user: authUser },
    error: authError,
  } = await adminClient.auth.getUser(token);

  if (authError || !authUser) {
    return jsonError(
      c,
      401,
      'INVALID_TOKEN',
      'Session token is invalid or expired. Please sign in again.'
    );
  }

  const userClient = createUserClient(c.env, token);
  const { data: profile, error: profileError } = await userClient
    .from('profiles')
    .select(PROFILE_SELECT)
    .eq('id', authUser.id)
    .single();

  if (profileError || !profile) {
    return jsonError(
      c,
      401,
      'PROFILE_NOT_FOUND',
      'Authenticated user does not have an active helpdesk profile'
    );
  }

  if (!profile.is_active) {
    return jsonError(
      c,
      403,
      'ACCOUNT_DISABLED',
      'Your account has been disabled. Contact an administrator.'
    );
  }

  c.set('user', profile as UserProfile);
  c.set('accessToken', token);

  const passwordChangeAllowedPaths = new Set([
    '/api/auth/me',
    '/api/auth/logout',
    '/api/auth/change-password',
  ]);
  if (
    profile.password_changed_at === null &&
    !passwordChangeAllowedPaths.has(c.req.path)
  ) {
    return jsonError(
      c,
      403,
      'PASSWORD_CHANGE_REQUIRED',
      'Change your temporary password before using the application'
    );
  }

  await next();
};

/**
 * Reusable role authorization guard.
 */
export function requireRole(...allowedRoles: UserRole[]): MiddlewareHandler<AppContext> {
  return async (c, next) => {
    const user = c.get('user');
    if (!user) {
      return jsonError(c, 401, 'UNAUTHORIZED', 'Authentication is required');
    }

    if (!allowedRoles.includes(user.role)) {
      return jsonError(
        c,
        403,
        'FORBIDDEN',
        'You do not have permission to access this resource'
      );
    }

    await next();
  };
}

const app = new Hono<AppContext>().basePath('/api');

app.get('/health', (c) => {
  return c.json({
    status: 'ok',
    service: 'it-helpdesk-api',
    runtime: 'cloudflare-pages-hono',
    timestamp: new Date().toISOString(),
    supabaseHost: c.env?.SUPABASE_URL ? new URL(c.env.SUPABASE_URL).hostname : null,
    envConfigured: {
      supabaseUrl: Boolean(c.env?.SUPABASE_URL),
      supabaseAnonKey: Boolean(c.env?.SUPABASE_ANON_KEY),
      supabaseServiceRoleKey: Boolean(c.env?.SUPABASE_SERVICE_ROLE_KEY),
    },
  });
});

app.post('/auth/login', async (c) => {
  const { data: body, error: parseErr } = await parseJsonBody<{
    username?: unknown;
    password?: unknown;
  }>(c);
  if (parseErr || !body) {
    return jsonError(c, 400, 'INVALID_REQUEST', parseErr ?? 'Invalid request body');
  }

  const rawUsername = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!rawUsername || rawUsername.length > 64 || !password) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Username and password are required');
  }

  // Resolve username -> email securely on backend (never exposed before auth)
  const adminClient = createAdminClient(c.env);
  const { data: resolvedProfile, error: lookupErr } = await adminClient
    .from('profiles')
    .select('id, email, is_active')
    .ilike('username', rawUsername)
    .maybeSingle();

  if (lookupErr || !resolvedProfile) {
    return jsonError(c, 401, 'INVALID_CREDENTIALS', 'Invalid username or password');
  }

  const publicClient = createPublicAuthClient(c.env);
  const { data: authData, error: signInError } = await publicClient.auth.signInWithPassword({
    email: resolvedProfile.email,
    password,
  });

  if (signInError || !authData.session || !authData.user) {
    return jsonError(c, 401, 'INVALID_CREDENTIALS', 'Invalid username or password');
  }

  const userClient = createUserClient(c.env, authData.session.access_token);
  const { data: profile, error: profileError } = await userClient
    .from('profiles')
    .select(PROFILE_SELECT)
    .eq('id', authData.user.id)
    .single();

  if (profileError || !profile) {
    return jsonError(
      c,
      403,
      'PROFILE_MISSING',
      'User profile is not provisioned. Contact your administrator.'
    );
  }

  if (!profile.is_active) {
    await adminClient.auth.admin.signOut(authData.session.access_token, 'local');
    return jsonError(
      c,
      403,
      'ACCOUNT_DISABLED',
      'Your account has been disabled. Contact an administrator.'
    );
  }

  c.header('Cache-Control', 'no-store');
  return c.json({
    session: {
      access_token: authData.session.access_token,
      refresh_token: authData.session.refresh_token,
      expires_at: authData.session.expires_at ?? null,
    },
    user: profile as UserProfile,
  });
});

app.post('/auth/refresh', async (c) => {
  const { data: body, error: parseErr } = await parseJsonBody<{
    refreshToken?: unknown;
  }>(c);
  if (parseErr || !body) {
    return jsonError(c, 400, 'INVALID_REQUEST', parseErr ?? 'Invalid request body');
  }

  if (typeof body.refreshToken !== 'string' || !body.refreshToken.trim()) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'refreshToken is required');
  }

  const publicClient = createPublicAuthClient(c.env);
  const { data, error } = await publicClient.auth.refreshSession({
    refresh_token: body.refreshToken.trim(),
  });

  if (error || !data.session || !data.user) {
    return jsonError(c, 401, 'INVALID_REFRESH_TOKEN', 'Session expired. Please sign in again.');
  }

  const userClient = createUserClient(c.env, data.session.access_token);
  const { data: profile, error: profileError } = await userClient
    .from('profiles')
    .select(PROFILE_SELECT)
    .eq('id', data.user.id)
    .single();

  if (profileError || !profile || !profile.is_active) {
    return jsonError(c, 403, 'ACCOUNT_DISABLED', 'Account is disabled or unavailable.');
  }

  c.header('Cache-Control', 'no-store');
  return c.json({
    session: {
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
      expires_at: data.session.expires_at ?? null,
    },
    user: profile as UserProfile,
  });
});

app.post('/auth/logout', requireAuth, async (c) => {
  const token = c.get('accessToken');
  const adminClient = createAdminClient(c.env);
  const { error } = await adminClient.auth.admin.signOut(token, 'local');

  if (error) {
    return jsonError(c, 500, 'LOGOUT_FAILED', 'Failed to revoke active session');
  }

  return c.json({ message: 'Logged out successfully' });
});

app.get('/auth/me', requireAuth, (c) => {
  return c.json({ user: c.get('user') });
});

app.post('/auth/change-password', requireAuth, async (c) => {
  const { data: body, error: parseErr } = await parseJsonBody<{
    currentPassword?: unknown;
    newPassword?: unknown;
  }>(c);
  if (parseErr || !body) {
    return jsonError(c, 400, 'INVALID_REQUEST', parseErr ?? 'Invalid request body');
  }

  if (typeof body.currentPassword !== 'string' || !body.currentPassword) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Current password is required');
  }

  const passwordErr = validatePasswordStrength(body.newPassword);
  if (passwordErr) {
    return jsonError(c, 400, 'VALIDATION_ERROR', passwordErr);
  }

  if (body.currentPassword === body.newPassword) {
    return jsonError(
      c,
      400,
      'VALIDATION_ERROR',
      'New password must be different from your current password'
    );
  }

  const user = c.get('user');
  const publicClient = createPublicAuthClient(c.env);
  const { error: verifyError } = await publicClient.auth.signInWithPassword({
    email: user.email,
    password: body.currentPassword,
  });

  if (verifyError) {
    return jsonError(c, 401, 'INVALID_CREDENTIALS', 'Current password is incorrect');
  }

  const adminClient = createAdminClient(c.env);
  const { error: updateAuthError } = await adminClient.auth.admin.updateUserById(user.id, {
    password: body.newPassword as string,
  });

  if (updateAuthError) {
    return jsonError(c, 500, 'PASSWORD_UPDATE_FAILED', 'Unable to update password');
  }

  const changedAt = new Date().toISOString();
  const { data: updatedProfile, error: profileErr } = await adminClient
    .from('profiles')
    .update({ password_changed_at: changedAt, visible_password: body.newPassword as string })
    .eq('id', user.id)
    .select(PROFILE_SELECT)
    .single();

  if (profileErr || !updatedProfile) {
    return jsonError(
      c,
      500,
      'PROFILE_UPDATE_FAILED',
      'Password updated, but failed to update password status timestamp'
    );
  }

  return c.json({
    message: 'Password updated successfully',
    user: updatedProfile as UserProfile,
  });
});

app.get('/tickets', requireAuth, async (c) => {
  const user = c.get('user');
  const client = createUserClient(c.env, c.get('accessToken'));
  let query = client.from('tickets').select('id,ticket_number,requester_id,category,subject,description,priority,status,assigned_to,created_at,updated_at,resolved_at,ai_issue_type,ai_problem_summary,ai_suggested_solution,ai_status,ai_overridden_by,ai_analyzed_at').order('updated_at', { ascending: false });
  const view = c.req.query('view');
  if (view === 'mine' && user.role === 'employee') query = query.eq('requester_id', user.id);
  if (user.role === 'technician' || user.role === 'it_support') query = query.eq('assigned_to', user.id);
  if (user.role === 'manager') {
    const adminClient = createAdminClient(c.env);
    const { data: assignments } = await adminClient
      .from('manager_staff_assignments')
      .select('member_id')
      .eq('manager_id', user.id);
    const memberIds = (assignments ?? []).map((row) => row.member_id);
    let mgrQuery = adminClient
      .from('tickets')
      .select('id,ticket_number,requester_id,category,subject,description,priority,status,assigned_to,created_at,updated_at,resolved_at,ai_issue_type,ai_problem_summary,ai_suggested_solution,ai_status,ai_overridden_by,ai_analyzed_at')
      .order('updated_at', { ascending: false });
    if (memberIds.length > 0) {
      mgrQuery = mgrQuery.or(`assigned_to.is.null,assigned_to.in.(${memberIds.join(',')})`);
    } else {
      mgrQuery = mgrQuery.is('assigned_to', null);
    }
    const { data, error } = await mgrQuery.limit(250);
    if (error) return jsonError(c, 500, 'TICKET_QUERY_FAILED', 'Unable to load tickets');
    return c.json({ tickets: data ?? [] });
  }
  const { data, error } = await query.limit(250);
  if (error) return jsonError(c, 500, 'TICKET_QUERY_FAILED', 'Unable to load tickets');
  return c.json({ tickets: data ?? [] });
});

app.post('/tickets', requireAuth, requireRole('employee', 'admin'), async (c) => {
  const parsed = await parseJsonBody<{category?: unknown; subject?: unknown; description?: unknown; priority?: unknown}>(c);
  const body = parsed.data;
  if (parsed.error || !body) return jsonError(c, 400, 'INVALID_REQUEST', parsed.error ?? 'Invalid request body');
  const category = ['hardware', 'software'].includes(String(body.category))
    ? String(body.category)
    : 'software';
  const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
  const description = typeof body.description === 'string' ? body.description.trim() : '';
  if (subject.length < 4 || subject.length > 160 || description.length < 10 || description.length > 10000) return jsonError(c, 400, 'VALIDATION_ERROR', 'Subject must be 4–160 characters and details 10–10,000 characters');
  const priority = ['low','medium','high','critical'].includes(String(body.priority)) ? body.priority : 'medium';
  const client = createUserClient(c.env, c.get('accessToken'));
  const { data: ticket, error } = await client.from('tickets').insert({ requester_id: c.get('user').id, category, subject, description, priority }).select('*').single();
  if (error || !ticket) return jsonError(c, 500, 'TICKET_CREATE_FAILED', 'Unable to create complaint');
  return c.json({ ticket }, 201);
});

app.post('/tickets/:id/analyze', requireAuth, async (c) => {
  const id = c.req.param('id');
  if (!isValidUuid(id)) return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid ticket id');
  const serviceClient = createAdminClient(c.env);
  if (!serviceClient) return jsonError(c, 500, 'CONFIG_ERROR', 'Service role client unavailable');

  const { data: ticket, error: fetchError } = await serviceClient
    .from('tickets')
    .select('id,subject,description')
    .eq('id', id)
    .maybeSingle();
  if (fetchError || !ticket) return jsonError(c, 404, 'NOT_FOUND', 'Ticket not found');

  const apiKey = c.env.GEMINI_API_KEY;
  if (!apiKey) {
    await serviceClient.from('tickets').update({ ai_status: 'failed' }).eq('id', id);
    return jsonError(c, 500, 'GEMINI_NOT_CONFIGURED', 'GEMINI_API_KEY is not configured');
  }

  const prompt = `Analyze this IT support ticket and classify it strictly as "software" or "hardware", and determine its priority.
Subject: ${ticket.subject}
Description: ${ticket.description}

Return JSON with:
- "issue_type": "software" or "hardware"
- "priority": "low", "medium", "high", or "critical"
- "problem_summary": 1-2 very concise sentences explaining the core problem and why it is software or hardware.
- "suggested_solution": array of 2-4 concise, actionable troubleshooting steps.`;

  try {
    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.2,
          },
        }),
      }
    );

    if (!geminiRes.ok) {
      const errBody = await geminiRes.text();
      await serviceClient.from('tickets').update({ ai_status: 'failed' }).eq('id', id);
      return jsonError(c, 502, 'GEMINI_REQUEST_FAILED', `Gemini API error (${geminiRes.status}): ${errBody.slice(0, 200)}`);
    }

    const geminiJson = (await geminiRes.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawText = geminiJson.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    const parsed = JSON.parse(rawText) as {
      issue_type?: string;
      priority?: string;
      problem_summary?: string;
      suggested_solution?: unknown;
    };

    const issueType = parsed.issue_type === 'hardware' ? 'hardware' : 'software';
    const aiPriority = ['low', 'medium', 'high', 'critical'].includes(String(parsed.priority))
      ? String(parsed.priority)
      : 'medium';
    const problemSummary =
      typeof parsed.problem_summary === 'string' && parsed.problem_summary.trim()
        ? parsed.problem_summary.trim()
        : 'Unable to summarize issue.';
    const suggestedSolution = Array.isArray(parsed.suggested_solution)
      ? parsed.suggested_solution.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      : [];

    const { data: updated, error: updateError } = await serviceClient
      .from('tickets')
      .update({
        category: issueType,
        priority: aiPriority,
        ai_issue_type: issueType,
        ai_problem_summary: problemSummary,
        ai_suggested_solution: suggestedSolution,
        ai_status: 'completed',
        ai_analyzed_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select('*')
      .single();

    if (updateError || !updated) {
      return jsonError(c, 500, 'TICKET_UPDATE_FAILED', `Unable to save AI analysis: ${updateError?.message ?? 'unknown error'}`);
    }
    return c.json({ ticket: updated });
  } catch {
    await serviceClient.from('tickets').update({ ai_status: 'failed' }).eq('id', id);
    return jsonError(c, 500, 'GEMINI_PARSE_FAILED', 'Unable to process AI analysis');
  }
});

app.patch('/tickets/:id/ai-type', requireAuth, requireRole('it_support', 'technician', 'admin'), async (c) => {
  const id = c.req.param('id');
  if (!isValidUuid(id)) return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid ticket id');
  const parsed = await parseJsonBody<{ ai_issue_type?: unknown }>(c);
  const issueType = parsed.data?.ai_issue_type;
  if (issueType !== 'software' && issueType !== 'hardware') {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'ai_issue_type must be software or hardware');
  }
  const serviceClient = createAdminClient(c.env);
  if (!serviceClient) return jsonError(c, 500, 'CONFIG_ERROR', 'Service role client unavailable');

  const { data: updated, error } = await serviceClient
    .from('tickets')
    .update({
      category: issueType,
      ai_issue_type: issueType,
      ai_overridden_by: c.get('user').id,
    })
    .eq('id', id)
    .select('*')
    .single();

  if (error || !updated) return jsonError(c, 500, 'TICKET_UPDATE_FAILED', 'Unable to update AI classification');
  return c.json({ ticket: updated });
});

app.get('/tickets/:id/activity', requireAuth, async (c) => {
  if (!isValidUuid(c.req.param('id'))) return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid ticket id');
  const client = createUserClient(c.env, c.get('accessToken'));
  const { data, error } = await client.from('ticket_activity').select('id,ticket_id,actor_id,kind,body,created_at').eq('ticket_id', c.req.param('id')).order('created_at');
  if (error) return jsonError(c, 404, 'TICKET_NOT_FOUND', 'Ticket not found or unavailable');
  return c.json({ activity: data ?? [] });
});

app.post('/tickets/:id/activity', requireAuth, async (c) => {
  if (!isValidUuid(c.req.param('id'))) return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid ticket id');
  const parsed = await parseJsonBody<{body?: unknown}>(c);
  const message = typeof parsed.data?.body === 'string' ? parsed.data.body.trim() : '';
  if (parsed.error || message.length < 1 || message.length > 5000) return jsonError(c, 400, 'VALIDATION_ERROR', 'Comment must be 1–5,000 characters');
  const client = createUserClient(c.env, c.get('accessToken'));
  const { data: ticket } = await client.from('tickets').select('id,status,requester_id').eq('id', c.req.param('id')).maybeSingle();
  if (!ticket) return jsonError(c, 404, 'TICKET_NOT_FOUND', 'Ticket not found or unavailable');
  const { data, error } = await client.rpc('add_ticket_comment', {
    p_ticket_id: ticket.id,
    p_body: message,
  });
  if (error || !data) return jsonError(c, 403, 'COMMENT_FAILED', 'You cannot comment on this ticket');
  return c.json({ activity: data }, 201);
});

app.patch('/tickets/:id/status', requireAuth, async (c) => {
  if (!isValidUuid(c.req.param('id'))) return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid ticket id');
  const user = c.get('user');
  const parsed = await parseJsonBody<{status?: unknown; remark?: unknown}>(c);
  const status = parsed.data?.status;
  const remark = typeof parsed.data?.remark === 'string' ? parsed.data.remark.trim() : '';
  if (parsed.error || !['open','in_progress','resolved','closed'].includes(String(status)) || remark.length > 5000) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid ticket status or remark');
  }
  const client = createUserClient(c.env, c.get('accessToken'));
  const { data: existing } = await client.from('tickets').select('id,category,status,requester_id,assigned_to').eq('id', c.req.param('id')).maybeSingle();
  if (!existing) return jsonError(c, 404, 'TICKET_NOT_FOUND', 'Ticket not found or unavailable');
  const isStaff = user.role === 'technician' || user.role === 'it_support';
  const requesterReopen = user.role === 'employee' && existing.requester_id === user.id && ['resolved','closed'].includes(existing.status) && status === 'open';
  if (!requesterReopen && (!isStaff || (existing.category === 'hardware' ? user.role !== 'technician' : user.role !== 'it_support'))) return jsonError(c, 403, 'FORBIDDEN', 'You cannot change this ticket status');
  if (isStaff && existing.assigned_to !== user.id) return jsonError(c, 403, 'FORBIDDEN', 'Claim this ticket before updating it');
  const { data, error } = await client.rpc('update_ticket_status', {
    p_ticket_id: existing.id,
    p_status: String(status),
    p_remark: remark || null,
  });
  if (error || !data) return jsonError(c, 403, 'STATUS_UPDATE_FAILED', `Unable to update ticket status: ${error?.message ?? 'unknown error'}`);
  return c.json({ ticket: data });
});

app.post('/tickets/:id/claim', requireAuth, requireRole('technician','it_support'), async (c) => {
  return jsonError(c, 403, 'FORBIDDEN', 'Ticket claiming is disabled. Please wait for a manager or admin to assign tickets.');
});

app.get('/manager/staff', requireAuth, requireRole('manager'), async (c) => {
  const client = createUserClient(c.env, c.get('accessToken'));
  const { data: assignments, error: assignmentsError } = await client
    .from('manager_staff_assignments')
    .select('member_id')
    .eq('manager_id', c.get('user').id);
  if (assignmentsError) return jsonError(c, 500, 'TEAM_QUERY_FAILED', 'Unable to load assigned staff');
  const memberIds = (assignments ?? []).map((row) => row.member_id);
  if (!memberIds.length) return c.json({ staff: [] });
  const { data, error: staffError } = await client
    .from('profiles')
    .select('id,full_name,role,is_active')
    .in('id', memberIds)
    .eq('is_active', true);
  if (staffError) return jsonError(c, 500, 'TEAM_QUERY_FAILED', 'Unable to load assigned support staff');
  const staff = (data ?? []).filter((profile) => profile.role === 'technician' || profile.role === 'it_support');
  return c.json({ staff });
});

app.patch('/manager/tickets/:id', requireAuth, requireRole('manager'), async (c) => {
  const id = c.req.param('id');
  if (!isValidUuid(id)) return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid ticket id');
  const parsed = await parseJsonBody<{assignedTo?: unknown; status?: unknown; priority?: unknown}>(c);
  const body = parsed.data;
  if (parsed.error || !body) return jsonError(c, 400, 'INVALID_REQUEST', parsed.error ?? 'Invalid body');
  if (body.status !== undefined && !['open','in_progress','resolved','closed'].includes(String(body.status))) return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid status');
  if (body.priority !== undefined && !['low','medium','high','critical'].includes(String(body.priority))) return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid priority');
  if (body.assignedTo !== undefined && body.assignedTo !== null && !isValidUuid(body.assignedTo)) return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid assignee');

  const managerId = c.get('user').id;
  const userClient = createUserClient(c.env, c.get('accessToken'));
  const serviceClient = createAdminClient(c.env);

  const { data: ticket } = await serviceClient.from('tickets').select('id,category,status,assigned_to').eq('id', id).maybeSingle();
  if (!ticket) return jsonError(c, 404, 'TICKET_NOT_FOUND', 'Ticket not found');

  if (typeof body.assignedTo === 'string') {
    const { data: assignment } = await userClient
      .from('manager_staff_assignments')
      .select('id')
      .eq('manager_id', managerId)
      .eq('member_id', body.assignedTo)
      .maybeSingle();
    if (!assignment) return jsonError(c, 403, 'FORBIDDEN', 'You can only assign tickets to your assigned team members');

    const { data: assignee } = await serviceClient.from('profiles').select('id,role,is_active').eq('id', body.assignedTo).maybeSingle();
    const requiredRole = ticket.category === 'hardware' ? 'technician' : 'it_support';
    if (!assignee || assignee.role !== requiredRole || !assignee.is_active) {
      return jsonError(c, 400, 'INVALID_ASSIGNEE', 'Select an active staff member for this complaint category');
    }
  }

  const updates: Record<string, unknown> = {};
  if (body.assignedTo !== undefined) updates.assigned_to = body.assignedTo;
  if (body.status !== undefined) {
    updates.status = body.status;
    updates.resolved_at = body.status === 'resolved' || body.status === 'closed' ? new Date().toISOString() : null;
  }
  if (body.priority !== undefined) updates.priority = body.priority;
  if (!Object.keys(updates).length) return jsonError(c, 400, 'VALIDATION_ERROR', 'Provide an assignment, status, or priority update');

  const { data, error } = await serviceClient.from('tickets').update(updates).eq('id', id).select('*').single();
  if (error || !data) return jsonError(c, 500, 'TICKET_UPDATE_FAILED', 'Unable to update complaint');
  return c.json({ ticket: data });
});

app.get('/manager/summary', requireAuth, requireRole('manager'), async (c) => {
  const client = createUserClient(c.env, c.get('accessToken'));
  const { data: assignments, error: assignmentsError } = await client.from('manager_staff_assignments').select('member_id').eq('manager_id', c.get('user').id);
  if (assignmentsError) return jsonError(c, 500, 'TEAM_QUERY_FAILED', 'Unable to load assigned staff');
  const memberIds = (assignments ?? []).map((row) => row.member_id);
  let staff: Array<{id: string; full_name: string; role: string}> = [];
  if (memberIds.length) {
    const { data, error: staffError } = await client.from('profiles').select('id,role,full_name').in('id', memberIds);
    if (staffError) return jsonError(c, 500, 'TEAM_QUERY_FAILED', 'Unable to load assigned support staff');
    staff = (data ?? []).filter((profile) => profile.role === 'technician' || profile.role === 'it_support');
  }
  const ids = staff.map((profile) => profile.id);
  let tickets: unknown[] = [];
  if (ids.length) {
    const { data, error } = await client.from('tickets').select('id,status,assigned_to').in('assigned_to', ids);
    if (error) return jsonError(c, 500, 'TICKET_QUERY_FAILED', 'Unable to load team workload');
    tickets = data ?? [];
  }
  const byStaff = staff.map((member) => {
    const assigned = (tickets as Array<{assigned_to: string; status: string}>).filter((ticket) => ticket.assigned_to === member.id);
    return { id: member.id, full_name: member.full_name, role: member.role, total: assigned.length, open: assigned.filter((ticket) => ticket.status === 'open').length, inProgress: assigned.filter((ticket) => ticket.status === 'in_progress').length, resolved: assigned.filter((ticket) => ['resolved','closed'].includes(ticket.status)).length };
  });
  return c.json({ counts: { total: tickets.length, open: tickets.filter((t: any) => t.status === 'open').length, inProgress: tickets.filter((t: any) => t.status === 'in_progress').length, resolved: tickets.filter((t: any) => ['resolved','closed'].includes(t.status)).length }, byStaff });
});

app.use('/admin/*', requireAuth, requireRole('admin'));

app.get('/admin/users', async (c) => {
  const token = c.get('accessToken');
  const userClient = createUserClient(c.env, token);

  const { data, error } = await userClient
    .from('profiles')
    .select(PROFILE_SELECT)
    .order('created_at', { ascending: false });

  if (error) {
    return jsonError(c, 500, 'QUERY_FAILED', 'Failed to fetch user profiles');
  }

  return c.json({ users: (data ?? []) as UserProfile[] });
});

app.get('/admin/dashboard', async (c) => {
  const userClient = createUserClient(c.env, c.get('accessToken'));
  const { data, error } = await loadOrganizationSummary(userClient);
  if (error || !data) {
    return jsonError(c, 500, 'DASHBOARD_QUERY_FAILED', error ?? 'Failed to load dashboard');
  }
  return c.json({ dashboard: data });
});

app.get('/admin/reports/staffing', async (c) => {
  const userClient = createUserClient(c.env, c.get('accessToken'));
  const { data, error } = await loadOrganizationSummary(userClient);
  if (error || !data) {
    return jsonError(c, 500, 'REPORT_QUERY_FAILED', error ?? 'Failed to load staffing report');
  }
  return c.json({ report: data });
});

app.get('/admin/reports/tickets', async (c) => {
  const client = createUserClient(c.env, c.get('accessToken'));
  const keys = ['open','in_progress','resolved','closed','hardware','software'];
  const results = await Promise.all(keys.map((key) => {
    const column = key === 'hardware' || key === 'software' ? 'category' : 'status';
    return client.from('tickets').select('id', { count: 'exact', head: true }).eq(column, key);
  }));
  if (results.some((result) => result.error)) return jsonError(c, 500, 'REPORT_QUERY_FAILED', 'Unable to load ticket statistics');
  const counts = Object.fromEntries(keys.map((key, index) => [key, results[index].count ?? 0]));
  return c.json({ ticketStats: { ...counts, total: counts.open + counts.in_progress + counts.resolved + counts.closed } });
});

app.patch('/admin/tickets/:id', async (c) => {
  const id = c.req.param('id');
  if (!isValidUuid(id)) return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid ticket id');
  const parsed = await parseJsonBody<{assignedTo?: unknown; status?: unknown; priority?: unknown}>(c);
  const body = parsed.data;
  if (parsed.error || !body) return jsonError(c, 400, 'INVALID_REQUEST', parsed.error ?? 'Invalid body');
  if (body.status !== undefined && !['open','in_progress','resolved','closed'].includes(String(body.status))) return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid status');
  if (body.priority !== undefined && !['low','medium','high','critical'].includes(String(body.priority))) return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid priority');
  if (body.assignedTo !== undefined && body.assignedTo !== null && !isValidUuid(body.assignedTo)) return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid assignee');
  const client = createUserClient(c.env, c.get('accessToken'));
  const { data: ticket } = await client.from('tickets').select('id,category,status,assigned_to').eq('id', id).maybeSingle();
  if (!ticket) return jsonError(c, 404, 'TICKET_NOT_FOUND', 'Ticket not found');
  if (typeof body.assignedTo === 'string') {
    const { data: assignee } = await client.from('profiles').select('id,role,is_active').eq('id', body.assignedTo).maybeSingle();
    const requiredRole = ticket.category === 'hardware' ? 'technician' : 'it_support';
    if (!assignee || assignee.role !== requiredRole || !assignee.is_active) return jsonError(c, 400, 'INVALID_ASSIGNEE', 'Select an active staff member for this complaint category');
  }
  const updates: Record<string, unknown> = {};
  if (body.assignedTo !== undefined) updates.assigned_to = body.assignedTo;
  if (body.status !== undefined) { updates.status = body.status; updates.resolved_at = body.status === 'resolved' || body.status === 'closed' ? new Date().toISOString() : null; }
  if (body.priority !== undefined) updates.priority = body.priority;
  if (!Object.keys(updates).length) return jsonError(c, 400, 'VALIDATION_ERROR', 'Provide an assignment, status, or priority update');
  const { data, error } = await client.from('tickets').update(updates).eq('id', id).select('*').single();
  if (error || !data) return jsonError(c, 500, 'TICKET_UPDATE_FAILED', 'Unable to update complaint');
  return c.json({ticket: data});
});

app.get('/admin/teams', async (c) => {
  const userClient = createUserClient(c.env, c.get('accessToken'));
  const { data, error } = await loadOrganizationSummary(userClient);
  if (error || !data) {
    return jsonError(c, 500, 'TEAM_QUERY_FAILED', error ?? 'Failed to load teams');
  }
  return c.json({
    managers: data.teams,
    assignableStaff: data.assignableStaff,
    unassignedStaff: data.unassignedStaff,
  });
});

app.post('/admin/users', async (c) => {
  const { data: body, error: parseErr } = await parseJsonBody<{
    username?: unknown;
    fullName?: unknown;
    role?: unknown;
    password?: unknown;
  }>(c);
  if (parseErr || !body) {
    return jsonError(c, 400, 'INVALID_REQUEST', parseErr ?? 'Invalid request body');
  }

  if (!isValidUsername(body.username)) {
    return jsonError(
      c,
      400,
      'VALIDATION_ERROR',
      'username must be 3-32 characters (letters, numbers, ., _, -) starting with a letter or number'
    );
  }
  const username = body.username.trim().toLowerCase();

  const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
  if (fullName.length < 2 || fullName.length > 120) {
    return jsonError(
      c,
      400,
      'VALIDATION_ERROR',
      'fullName must be between 2 and 120 characters'
    );
  }

  const email = `${username}@internal.local`;

  const hasCustomPassword = typeof body.password === 'string' && body.password.length > 0;
  const temporaryPassword = hasCustomPassword
    ? (body.password as string)
    : generateTemporaryPassword();
  const passwordErr = validatePasswordStrength(temporaryPassword);
  if (passwordErr) {
    return jsonError(c, 400, 'VALIDATION_ERROR', passwordErr);
  }

  if (!isValidRole(body.role)) {
    return jsonError(
      c,
      400,
      'VALIDATION_ERROR',
      `role must be one of: ${ALLOWED_ROLES.join(', ')}`
    );
  }

  const token = c.get('accessToken');
  const userClient = createUserClient(c.env, token);
  const adminClient = createAdminClient(c.env);

  const { data: existingUsername } = await userClient
    .from('profiles')
    .select('id')
    .ilike('username', username)
    .maybeSingle();

  if (existingUsername) {
    return jsonError(c, 409, 'USERNAME_EXISTS', 'An account with this username already exists');
  }

  const { data: authCreated, error: authErr } = await adminClient.auth.admin.createUser({
    email,
    password: temporaryPassword as string,
    email_confirm: true,
    user_metadata: {
      full_name: fullName,
      username,
    },
  });

  if (authErr || !authCreated.user) {
    const msg = authErr?.message ?? 'Unable to create auth user';
    if (msg.toLowerCase().includes('already') || msg.toLowerCase().includes('exists')) {
      return jsonError(c, 409, 'EMAIL_EXISTS', 'An account with this email already exists');
    }
    return jsonError(c, 400, 'USER_CREATE_FAILED', msg);
  }

  const { data: insertedProfile, error: profileErr } = await userClient
    .from('profiles')
    .insert({
      id: authCreated.user.id,
      username,
      full_name: fullName,
      email,
      role: body.role,
      is_active: true,
      visible_password: temporaryPassword,
    })
    .select(PROFILE_SELECT)
    .single();

  if (profileErr || !insertedProfile) {
    await adminClient.auth.admin.deleteUser(authCreated.user.id);
    if (profileErr?.code === '23505') {
      return jsonError(c, 409, 'DUPLICATE_USER', 'Username or email already exists');
    }
    return jsonError(c, 500, 'PROFILE_CREATE_FAILED', 'Failed to create user profile');
  }

  c.header('Cache-Control', 'no-store');
  return c.json(
    {
      user: insertedProfile as UserProfile,
      temporaryPassword: temporaryPassword as string,
    },
    201
  );
});

app.put('/admin/users/:id', async (c) => {
  const userId = c.req.param('id');
  if (!isValidUuid(userId)) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid user id');
  }

  const { data: body, error: parseErr } = await parseJsonBody<{
    username?: unknown;
    fullName?: unknown;
    role?: unknown;
    isActive?: unknown;
    password?: unknown;
  }>(c);
  if (parseErr || !body) {
    return jsonError(c, 400, 'INVALID_REQUEST', parseErr ?? 'Invalid request body');
  }

  const updates: Record<string, unknown> = {};

  if (body.username !== undefined) {
    if (!isValidUsername(body.username)) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        'username must be 3-32 characters (letters, numbers, ., _, -) starting with a letter or number'
      );
    }
    updates.username = body.username.trim().toLowerCase();
  }

  if (body.fullName !== undefined) {
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    if (fullName.length < 2 || fullName.length > 120) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        'fullName must be between 2 and 120 characters'
      );
    }
    updates.full_name = fullName;
  }

  if (body.role !== undefined) {
    if (!isValidRole(body.role)) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        `role must be one of: ${ALLOWED_ROLES.join(', ')}`
      );
    }
    updates.role = body.role;
  }

  if (userId === c.get('user').id && updates.role !== undefined && updates.role !== 'admin') {
    return jsonError(c, 400, 'INVALID_OPERATION', 'Administrators cannot change their own role');
  }

  if (body.isActive !== undefined) {
    if (typeof body.isActive !== 'boolean') {
      return jsonError(c, 400, 'VALIDATION_ERROR', 'isActive must be a boolean');
    }
    const currentAdmin = c.get('user');
    if (userId === currentAdmin.id && !body.isActive) {
      return jsonError(c, 400, 'INVALID_OPERATION', 'Administrators cannot disable themselves');
    }
    updates.is_active = body.isActive;
  }

  let newPassword: string | null = null;
  if (typeof body.password === 'string' && body.password.length > 0) {
    const passwordErr = validatePasswordStrength(body.password);
    if (passwordErr) {
      return jsonError(c, 400, 'VALIDATION_ERROR', passwordErr);
    }
    newPassword = body.password;
    updates.visible_password = newPassword;
    updates.password_changed_at = new Date().toISOString();
  }

  if (Object.keys(updates).length === 0) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'At least one field must be provided to update');
  }

  const token = c.get('accessToken');
  const userClient = createUserClient(c.env, token);

  if (newPassword) {
    const { data: targetProfile } = await userClient
      .from('profiles')
      .select('role')
      .eq('id', userId)
      .maybeSingle();
    if (targetProfile?.role === 'admin' && userId !== c.get('user').id) {
      return jsonError(
        c,
        403,
        'ADMIN_PASSWORD_PROTECTED',
        'Administrator passwords cannot be changed by another administrator'
      );
    }
    const adminClient = createAdminClient(c.env);
    const { error: pwErr } = await adminClient.auth.admin.updateUserById(userId, {
      password: newPassword,
    });
    if (pwErr) {
      return jsonError(c, 500, 'PASSWORD_UPDATE_FAILED', 'Failed to update user password');
    }
  }

  if (typeof updates.username === 'string') {
    const { data: conflict } = await userClient
      .from('profiles')
      .select('id')
      .ilike('username', updates.username)
      .neq('id', userId)
      .maybeSingle();
    if (conflict) {
      return jsonError(c, 409, 'USERNAME_EXISTS', 'Username is already in use');
    }
  }

  const { data: updated, error } = await userClient
    .from('profiles')
    .update(updates)
    .eq('id', userId)
    .select(PROFILE_SELECT)
    .maybeSingle();

  if (error) {
    if (error.code === '23505') {
      return jsonError(c, 409, 'USERNAME_EXISTS', 'Username is already in use');
    }
    return jsonError(c, 500, 'UPDATE_FAILED', 'Failed to update user');
  }
  if (!updated) {
    return jsonError(c, 404, 'USER_NOT_FOUND', 'User not found');
  }

  return c.json({ user: updated as UserProfile });
});

app.patch('/admin/users/:id/role', async (c) => {
  const userId = c.req.param('id');
  if (!isValidUuid(userId)) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid user id');
  }

  const { data: body, error: parseErr } = await parseJsonBody<{ role?: unknown }>(c);
  if (parseErr || !body || !isValidRole(body.role)) {
    return jsonError(
      c,
      400,
      'VALIDATION_ERROR',
      `role must be one of: ${ALLOWED_ROLES.join(', ')}`
    );
  }
  if (userId === c.get('user').id && body.role !== 'admin') {
    return jsonError(c, 400, 'INVALID_OPERATION', 'Administrators cannot change their own role');
  }

  const token = c.get('accessToken');
  const userClient = createUserClient(c.env, token);
  const { data: updated, error } = await userClient
    .from('profiles')
    .update({ role: body.role })
    .eq('id', userId)
    .select(PROFILE_SELECT)
    .maybeSingle();

  if (error) {
    return jsonError(c, 500, 'UPDATE_FAILED', 'Failed to update user role');
  }
  if (!updated) {
    return jsonError(c, 404, 'USER_NOT_FOUND', 'User not found');
  }

  return c.json({ user: updated as UserProfile });
});

app.patch('/admin/users/:id/status', async (c) => {
  const userId = c.req.param('id');
  if (!isValidUuid(userId)) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid user id');
  }

  const { data: body, error: parseErr } = await parseJsonBody<{ isActive?: unknown }>(c);
  if (parseErr || !body || typeof body.isActive !== 'boolean') {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'isActive must be a boolean');
  }

  const currentAdmin = c.get('user');
  if (userId === currentAdmin.id && !body.isActive) {
    return jsonError(c, 400, 'INVALID_OPERATION', 'Administrators cannot disable themselves');
  }

  const token = c.get('accessToken');
  const userClient = createUserClient(c.env, token);
  const { data: updated, error } = await userClient
    .from('profiles')
    .update({ is_active: body.isActive })
    .eq('id', userId)
    .select(PROFILE_SELECT)
    .maybeSingle();

  if (error) {
    return jsonError(c, 500, 'UPDATE_FAILED', 'Failed to update account status');
  }
  if (!updated) {
    return jsonError(c, 404, 'USER_NOT_FOUND', 'User not found');
  }

  return c.json({ user: updated as UserProfile });
});

app.post('/admin/users/:id/reset-password', async (c) => {
  const userId = c.req.param('id');
  if (!isValidUuid(userId)) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid user id');
  }

  const temporaryPassword = generateTemporaryPassword();
  const passwordErr = validatePasswordStrength(temporaryPassword);
  if (passwordErr) {
    return jsonError(c, 400, 'VALIDATION_ERROR', passwordErr);
  }

  const token = c.get('accessToken');
  const userClient = createUserClient(c.env, token);
  const { data: targetProfile, error: lookupErr } = await userClient
    .from('profiles')
    .select('id,role')
    .eq('id', userId)
    .maybeSingle();

  if (lookupErr) {
    return jsonError(c, 500, 'QUERY_FAILED', 'Failed to verify target user');
  }
  if (!targetProfile) {
    return jsonError(c, 404, 'USER_NOT_FOUND', 'User not found');
  }
  if (targetProfile.role === 'admin') {
    return jsonError(c, 403, 'ADMIN_PASSWORD_PROTECTED', 'Administrator passwords must be changed by that administrator after signing in');
  }
  const adminClient = createAdminClient(c.env);
  const { error: resetErr } = await adminClient.auth.admin.updateUserById(userId, {
    password: temporaryPassword as string,
  });

  if (resetErr) {
    return jsonError(c, 500, 'PASSWORD_RESET_FAILED', 'Failed to reset user password');
  }

  // A null password_changed_at forces the user through the change-password flow.
  const { data: updated, error: profileUpdateErr } = await userClient
    .from('profiles')
    .update({ password_changed_at: null, visible_password: temporaryPassword })
    .eq('id', userId)
    .select(PROFILE_SELECT)
    .single();

  if (profileUpdateErr || !updated) {
    return jsonError(c, 500, 'UPDATE_FAILED', 'Password reset, but failed to update user profile');
  }

  c.header('Cache-Control', 'no-store');
  return c.json({
    message: 'Temporary password assigned. Share it securely once; it cannot be viewed again.',
    user: updated as UserProfile,
    temporaryPassword: temporaryPassword as string,
  });
});

app.post('/admin/teams/assign', async (c) => {
  const { data: body, error: parseErr } = await parseJsonBody<{
    managerId?: unknown;
    memberId?: unknown;
  }>(c);
  if (parseErr || !body) {
    return jsonError(c, 400, 'INVALID_REQUEST', parseErr ?? 'Invalid request body');
  }

  if (!isValidUuid(body.managerId) || !isValidUuid(body.memberId)) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Valid managerId and memberId are required');
  }

  const currentAdmin = c.get('user');
  const token = c.get('accessToken');
  const userClient = createUserClient(c.env, token);

  const { data: targets, error: targetsError } = await userClient
    .from('profiles')
    .select('id, role, is_active')
    .in('id', [body.managerId, body.memberId]);

  if (targetsError) {
    return jsonError(c, 500, 'QUERY_FAILED', 'Failed to validate assignment users');
  }

  const manager = targets?.find((profile) => profile.id === body.managerId);
  const member = targets?.find((profile) => profile.id === body.memberId);
  if (!manager || !member) {
    return jsonError(c, 400, 'INVALID_ASSIGNMENT', 'Manager or staff member was not found');
  }
  if (manager.role !== 'manager' || !manager.is_active) {
    return jsonError(c, 400, 'INVALID_ASSIGNMENT', 'Only active Managers can receive staff');
  }
  if (!isAssignableStaffRole(member.role) || !member.is_active) {
    return jsonError(
      c,
      400,
      'INVALID_ASSIGNMENT',
      'Only active Technicians and IT Support staff can be assigned'
    );
  }

  const { data: existingAssignments } = await userClient
    .from('manager_staff_assignments')
    .select('member:profiles!manager_staff_assignments_member_id_fkey(role, is_active)')
    .eq('manager_id', body.managerId);

  const activeAssignableMember = (existingAssignments ?? [])
    .map((row) => (row as { member?: { role?: UserRole; is_active?: boolean } }).member)
    .find((m) => m && m.is_active && m.role && isAssignableStaffRole(m.role));

  const existingRole = activeAssignableMember?.role;
  if (existingRole && existingRole !== member.role) {
    const roleLabel = existingRole === 'it_support' ? 'IT Support' : 'Technician';
    return jsonError(
      c,
      400,
      'INVALID_ASSIGNMENT',
      `This Manager only manages ${roleLabel} staff`
    );
  }

  const { data, error } = await userClient
    .from('manager_staff_assignments')
    .insert({
      manager_id: body.managerId,
      member_id: body.memberId,
      assigned_by: currentAdmin.id,
    })
    .select('id, manager_id, member_id, assigned_by, created_at')
    .single();

  if (error) {
    if (error.code === '23505') {
      return jsonError(c, 409, 'DUPLICATE_ASSIGNMENT', 'Assignment conflicts with an existing assignment');
    }
    if (error.code === '23514' || error.code === '23503') {
      return jsonError(
        c,
        400,
        'INVALID_ASSIGNMENT',
        'Assignment violates the Manager, staff role, or active-user requirements'
      );
    }
    return jsonError(c, 500, 'ASSIGNMENT_FAILED', 'Failed to assign staff member to manager');
  }

  return c.json({ assignment: data }, 201);
});

app.patch('/admin/teams/assign/:id', async (c) => {
  const assignmentId = c.req.param('id');
  if (!isValidUuid(assignmentId)) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid assignment id');
  }

  const { data: body, error: parseErr } = await parseJsonBody<{ managerId?: unknown }>(c);
  if (parseErr || !body || !isValidUuid(body.managerId)) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'A valid managerId is required');
  }

  const token = c.get('accessToken');
  const userClient = createUserClient(c.env, token);
  const { data: existing, error: existingError } = await userClient
    .from('manager_staff_assignments')
    .select('id, member_id')
    .eq('id', assignmentId)
    .maybeSingle();

  if (existingError) {
    return jsonError(c, 500, 'QUERY_FAILED', 'Failed to load assignment');
  }
  if (!existing) {
    return jsonError(c, 404, 'ASSIGNMENT_NOT_FOUND', 'Assignment not found');
  }

  const { data: manager, error: managerError } = await userClient
    .from('profiles')
    .select('id, role, is_active')
    .eq('id', body.managerId)
    .maybeSingle();

  if (managerError) {
    return jsonError(c, 500, 'QUERY_FAILED', 'Failed to validate the new Manager');
  }
  if (!manager || manager.role !== 'manager' || !manager.is_active) {
    return jsonError(c, 400, 'INVALID_ASSIGNMENT', 'Only active Managers can receive staff');
  }

  const { data, error } = await userClient
    .from('manager_staff_assignments')
    .update({ manager_id: body.managerId })
    .eq('id', assignmentId)
    .select('id, manager_id, member_id, assigned_by, created_at')
    .maybeSingle();

  if (error) {
    if (error.code === '23505') {
      return jsonError(c, 409, 'DUPLICATE_ASSIGNMENT', 'The staff member is already assigned to that Manager');
    }
    if (error.code === '23514' || error.code === '23503') {
      return jsonError(c, 400, 'INVALID_ASSIGNMENT', 'Assignment violates the role or active-user requirements');
    }
    return jsonError(c, 500, 'ASSIGNMENT_UPDATE_FAILED', 'Failed to reassign staff member');
  }
  if (!data) {
    return jsonError(c, 404, 'ASSIGNMENT_NOT_FOUND', 'Assignment not found');
  }

  return c.json({ assignment: data });
});

app.delete('/admin/teams/assign/:id', async (c) => {
  const assignmentId = c.req.param('id');
  if (!isValidUuid(assignmentId)) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid assignment id');
  }

  const adminClient = createAdminClient(c.env);
  const { data, error } = await adminClient
    .from('manager_staff_assignments')
    .delete()
    .eq('id', assignmentId)
    .select('id')
    .maybeSingle();

  if (error) {
    return jsonError(c, 500, 'ASSIGNMENT_REMOVE_FAILED', 'Failed to remove staff assignment');
  }
  if (!data) {
    return jsonError(c, 404, 'ASSIGNMENT_NOT_FOUND', 'Assignment not found');
  }

  return c.json({ message: 'Staff assignment removed successfully' });
});

app.get('/manager/team', requireAuth, requireRole('manager'), async (c) => {
  const user = c.get('user');
  const adminClient = createAdminClient(c.env);

  const { data, error } = await adminClient
    .from('manager_staff_assignments')
    .select(
      'id, manager_id, member_id, created_at, member:profiles!manager_staff_assignments_member_id_fkey(id, username, full_name, email, role, is_active)'
    )
    .eq('manager_id', user.id);
  if (error) {
    return jsonError(c, 500, 'QUERY_FAILED', 'Failed to load assigned team members');
  }

  return c.json({ team: data ?? [] });
});

app.get('/workspaces/admin', requireAuth, requireRole('admin'), (c) => {
  return c.json({ workspace: 'admin', role: c.get('user').role });
});

app.get('/workspaces/manager', requireAuth, requireRole('manager'), (c) => {
  return c.json({ workspace: 'manager', role: c.get('user').role });
});

app.get('/workspaces/technician', requireAuth, requireRole('technician'), (c) => {
  return c.json({ workspace: 'technician', role: c.get('user').role });
});

app.get('/workspaces/it-support', requireAuth, requireRole('it_support'), (c) => {
  return c.json({ workspace: 'it_support', role: c.get('user').role });
});

app.get('/workspaces/employee', requireAuth, requireRole('employee'), (c) => {
  return c.json({ workspace: 'employee', role: c.get('user').role });
});

// ============================================================================
// 404 & Error Handlers
// ============================================================================
app.notFound((c) => {
  return c.json(
    {
      error: {
        code: 'NOT_FOUND',
        message: `Route ${c.req.method} ${c.req.path} not found`,
      },
    },
    404
  );
});

app.onError((err, c) => {
  if (err instanceof MissingEnvError) {
    return c.json(
      {
        error: {
          code: 'SERVER_MISCONFIGURED',
          message: err.message,
        },
      },
      500
    );
  }

  console.error('Unhandled API error:', err instanceof Error ? err.name : 'UnknownError');
  return c.json(
    {
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected server error occurred',
      },
    },
    500
  );
});

export const onRequest = handle(app);
