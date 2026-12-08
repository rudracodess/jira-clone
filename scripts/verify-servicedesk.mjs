/**
 * ServiceDesk integration and RLS verification script
 * Usage:
 *   TEST_SUPABASE_URL=... TEST_SUPABASE_ANON_KEY=... TEST_SUPABASE_SERVICE_ROLE_KEY=... \\
 *   node scripts/verify-servicedesk.mjs <admin-username> <admin-password> [api-base-url]
 *
 * Tests username-based login, JWT validation, refresh, logout, admin user creation,
 * user editing, admin password reset, duplicate username/email rejection,
 * RBAC across all 5 roles, password change, and RLS policies.
 * Automatically cleans up temporary test users created during the run.
 */

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.TEST_SUPABASE_URL;
const supabaseAnonKey = process.env.TEST_SUPABASE_ANON_KEY;
const supabaseServiceRoleKey = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;

const adminUsername = process.argv[2] || process.env.ADMIN_USERNAME;
const adminPassword = process.argv[3] || process.env.ADMIN_PASSWORD;
const baseUrl = (process.argv[4] || 'http://127.0.0.1:8788').replace(/\/$/, '');

if (!supabaseUrl || !supabaseAnonKey || !supabaseServiceRoleKey) {
  console.error(
    'Set TEST_SUPABASE_URL, TEST_SUPABASE_ANON_KEY, and TEST_SUPABASE_SERVICE_ROLE_KEY for an isolated test project.'
  );
  process.exit(1);
}

const testDbUrl = new URL(supabaseUrl);
const testApiUrl = new URL(baseUrl);
const localHosts = new Set(['localhost', '127.0.0.1', '::1']);
const isLocalDb = localHosts.has(testDbUrl.hostname);
const isLocalApi = localHosts.has(testApiUrl.hostname);
if (!isLocalDb) {
  const expectedRef = process.env.TEST_SUPABASE_PROJECT_REF;
  const confirmedRef = process.env.CONFIRM_MUTATING_TEST_PROJECT_REF;
  if (!expectedRef || expectedRef !== confirmedRef || !testDbUrl.hostname.startsWith(`${expectedRef}.`)) {
    console.error('Refusing remote integration run: explicitly match TEST_SUPABASE_PROJECT_REF and CONFIRM_MUTATING_TEST_PROJECT_REF.');
    process.exit(1);
  }
}
if (!isLocalApi && process.env.CONFIRM_MUTATING_TEST_API_URL !== baseUrl) {
  console.error('Refusing non-local API run: set CONFIRM_MUTATING_TEST_API_URL to the exact isolated test API URL.');
  process.exit(1);
}

if (!adminUsername || !adminPassword) {
  console.error(
    'Usage: node scripts/verify-servicedesk.mjs <admin-username> <admin-password> [api-base-url]'
  );
  process.exit(1);
}

const supabaseAdmin = createClient(supabaseUrl, supabaseServiceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const createdUserIds = [];
const createdTicketIds = [];

async function api(route, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

function makeScopedClient(token) {
  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
}

async function cleanup() {
  for (const ticketId of createdTicketIds) {
    try { await supabaseAdmin.from('tickets').delete().eq('id', ticketId); } catch { /* Ignore cleanup failure */ }
  }
  for (const uid of createdUserIds) {
    try {
      await supabaseAdmin.from('profiles').delete().eq('id', uid);
      await supabaseAdmin.auth.admin.deleteUser(uid);
    } catch {
      // Ignore cleanup failure
    }
  }
}

async function runTests() {
  const suffix = Date.now();
  const tempPassword = 'TempPass!2026';
  const changedPassword = 'NewPass!2026';
  const resetPassword = 'ResetPass!2026';

  console.log(`Running verification against ${baseUrl}...`);

  // 1. Health check
  const health = await api('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.json.supabaseHost, testDbUrl.hostname, 'API and direct test clients must target the same Supabase project');
  assert.equal(health.json.envConfigured.supabaseUrl, true);
  assert.equal(health.json.envConfigured.supabaseAnonKey, true);
  assert.equal(health.json.envConfigured.supabaseServiceRoleKey, true);
  console.log('PASS: /api/health confirms all backend env vars configured');

  // 2. Unauthenticated & invalid JWT rejection
  assert.equal((await api('/api/auth/me')).status, 401);
  assert.equal((await api('/api/auth/me', { token: 'invalid.jwt.token' })).status, 401);

  const fakeExpiredJwt =
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' +
    Buffer.from(
      JSON.stringify({ sub: '00000000-0000-0000-0000-000000000000', exp: 1000 })
    ).toString('base64url') +
    '.invalidsignature';
  assert.equal((await api('/api/auth/me', { token: fakeExpiredJwt })).status, 401);
  console.log('PASS: Missing, invalid, and forged/expired JWTs rejected with 401');

  // 3. Incorrect password & unknown username rejection (uniform 401)
  const badLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { username: adminUsername, password: 'WrongPassword123!' },
  });
  assert.equal(badLogin.status, 401);

  const unknownUser = await api('/api/auth/login', {
    method: 'POST',
    body: { username: `nonexistent_${suffix}`, password: 'WrongPassword123!' },
  });
  assert.equal(unknownUser.status, 401);
  console.log('PASS: Incorrect password and unknown username rejected uniformly with 401');

  // 4. Admin username login & /api/auth/me
  const adminLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { username: adminUsername, password: adminPassword },
  });
  assert.equal(adminLogin.status, 200);
  assert.equal(adminLogin.json.user.role, 'admin');
  const adminToken = adminLogin.json.session.access_token;
  const adminRefresh = adminLogin.json.session.refresh_token;

  const adminMe = await api('/api/auth/me', { token: adminToken });
  assert.equal(adminMe.status, 200);
  assert.equal(adminMe.json.user.username, adminUsername.toLowerCase());
  console.log('PASS: Admin username login and /api/auth/me succeeded');

  // 5. Session restoration via refresh token
  const refreshed = await api('/api/auth/refresh', {
    method: 'POST',
    body: { refreshToken: adminRefresh },
  });
  assert.equal(refreshed.status, 200);
  const activeAdminToken = refreshed.json.session.access_token;
  console.log('PASS: Session restoration via /api/auth/refresh succeeded');

  // 6. Admin-only account creation with username + duplicate username/email rejection
  const testUsers = [
    { key: 'managerA', username: `mgr_a_${suffix}`, fullName: 'Manager A Test', email: `p2.manager.a.${suffix}@example.com`, role: 'manager' },
    { key: 'managerB', username: `mgr_b_${suffix}`, fullName: 'Manager B Test', email: `p2.manager.b.${suffix}@example.com`, role: 'manager' },
    { key: 'tech1', username: `tech_1_${suffix}`, fullName: 'Tech One Test', email: `p2.tech.1.${suffix}@example.com`, role: 'technician' },
    { key: 'tech2', username: `tech_2_${suffix}`, fullName: 'Tech Two Test', email: `p2.tech.2.${suffix}@example.com`, role: 'technician' },
    { key: 'support1', username: `sup_1_${suffix}`, fullName: 'IT Support Test', email: `p2.support.1.${suffix}@example.com`, role: 'it_support' },
    { key: 'employee1', username: `emp_1_${suffix}`, fullName: 'Employee Test', email: `p2.emp.1.${suffix}@example.com`, role: 'employee' },
  ];

  const created = {};
  for (const u of testUsers) {
    const res = await api('/api/admin/users', {
      method: 'POST',
      token: activeAdminToken,
      body: {
        username: u.username,
        fullName: u.fullName,
        email: u.email,
        temporaryPassword: tempPassword,
        role: u.role,
      },
    });
    assert.equal(res.status, 201, `Expected 201 creating ${u.role}, got ${res.status}: ${JSON.stringify(res.json)}`);
    assert.equal(res.json.user.username, u.username);
    assert.equal(res.json.temporaryPassword, tempPassword);
    created[u.key] = res.json.user;
    createdUserIds.push(res.json.user.id);
  }
  console.log('PASS: Admin created users across manager, technician, it_support, employee');

  const dupUsername = await api('/api/admin/users', {
    method: 'POST',
    token: activeAdminToken,
    body: {
      username: created.employee1.username,
      fullName: 'Duplicate Username',
      email: `unique.${suffix}@example.com`,
      temporaryPassword: tempPassword,
      role: 'employee',
    },
  });
  assert.equal(dupUsername.status, 409);

  const dupEmail = await api('/api/admin/users', {
    method: 'POST',
    token: activeAdminToken,
    body: {
      username: `unique_user_${suffix}`,
      fullName: 'Duplicate Email',
      email: created.employee1.email,
      temporaryPassword: tempPassword,
      role: 'employee',
    },
  });
  assert.equal(dupEmail.status, 409);
  console.log('PASS: Duplicate username and duplicate email rejected with 409');

  // 7. Assign tech1 to managerA and tech2 to managerB
  assert.equal(
    (
      await api('/api/admin/teams/assign', {
        method: 'POST',
        token: activeAdminToken,
        body: { managerId: created.managerA.id, memberId: created.tech1.id },
      })
    ).status,
    201
  );
  assert.equal(
    (
      await api('/api/admin/teams/assign', {
        method: 'POST',
        token: activeAdminToken,
        body: { managerId: created.managerB.id, memberId: created.tech2.id },
      })
    ).status,
    201
  );
  assert.equal(
    (
      await api('/api/admin/teams/assign', {
        method: 'POST',
        token: activeAdminToken,
        body: { managerId: created.managerA.id, memberId: created.tech1.id },
      })
    ).status,
    409
  );
  console.log('PASS: Manager-staff assignments created and duplicate assignment rejected');
  assert.equal((await api('/api/admin/teams/assign', {
    method: 'POST', token: activeAdminToken,
    body: { managerId: created.managerA.id, memberId: created.employee1.id },
  })).status, 201);

  // 8. Log in as each role via username and verify RBAC across all 5 roles
  const tokens = { admin: activeAdminToken };
  for (const key of ['managerA', 'tech1', 'support1', 'employee1']) {
    const loginRes = await api('/api/auth/login', {
      method: 'POST',
      body: { username: created[key].username, password: tempPassword },
    });
    assert.equal(loginRes.status, 200);
    tokens[key] = loginRes.json.session.access_token;
  }

  // Ticket lifecycle, generated metadata, activity integrity and IDOR checks.
  const ticketCreate = await api('/api/tickets', {
    method: 'POST', token: tokens.employee1,
    body: { category: 'hardware', subject: 'Laptop will not start', description: 'The laptop powers off immediately after pressing the power button.', priority: 'high' },
  });
  assert.equal(ticketCreate.status, 201);
  const ticketId = ticketCreate.json.ticket.id;
  createdTicketIds.push(ticketId);
  const initialEmployeeClient = makeScopedClient(tokens.employee1);
  const initialActivity = await initialEmployeeClient.from('ticket_activity')
    .select('kind,body,created_at').eq('ticket_id', ticketId);
  assert.equal(initialActivity.error, null);
  assert.equal(initialActivity.data.filter((row) => row.kind === 'created').length, 1);

  // Direct authenticated INSERT may supply spoofed metadata, but the database
  // must replace it with generated values.
  const forgedTicketId = randomUUID();
  const forgedTime = '2001-01-01T00:00:00.000Z';
  const generatedTicket = await initialEmployeeClient.from('tickets').insert({
    id: forgedTicketId,
    requester_id: created.employee1.id,
    category: 'hardware',
    subject: 'Metadata generation check',
    description: 'This ticket verifies database-generated identity and timestamps.',
    created_at: forgedTime,
    updated_at: forgedTime,
  }).select('id,created_at,updated_at').single();
  if (generatedTicket.data?.id) createdTicketIds.push(generatedTicket.data.id);
  assert.equal(generatedTicket.error, null, generatedTicket.error?.message);
  assert.notEqual(generatedTicket.data.id, forgedTicketId);
  assert.ok(Date.parse(generatedTicket.data.created_at) > Date.parse(forgedTime));
  assert.equal(generatedTicket.data.updated_at, generatedTicket.data.created_at);

  // Authenticated clients cannot directly insert even plausible system events.
  const forgedActivity = await initialEmployeeClient.from('ticket_activity').insert({
    id: randomUUID(),
    ticket_id: ticketId,
    actor_id: created.employee1.id,
    kind: 'status',
    body: 'Status changed to open',
    created_at: forgedTime,
  });
  assert.ok(forgedActivity.error);

  assert.equal((await api('/api/tickets', { token: tokens.employee1 })).json.tickets.some((ticket) => ticket.id === ticketId), true);
  assert.equal((await api('/api/tickets', { token: tokens.managerA })).json.tickets.some((ticket) => ticket.id === ticketId), false);
  assert.equal((await api(`/api/tickets/${ticketId}/claim`, { method: 'POST', token: tokens.support1 })).status, 409);
  assert.equal((await api(`/api/tickets/${ticketId}/activity`, {
    method: 'POST', token: tokens.tech1, body: { body: 'Unassigned queue comment must be denied.' },
  })).status, 403);
  assert.equal((await api(`/api/tickets/${ticketId}/claim`, { method: 'POST', token: tokens.tech1 })).status, 200);
  assert.equal((await api('/api/tickets', { token: tokens.managerA })).json.tickets.some((ticket) => ticket.id === ticketId), true);
  assert.equal((await api('/api/tickets', { token: tokens.managerB })).json.tickets.some((ticket) => ticket.id === ticketId), false);
  const managerActivity = await api(`/api/tickets/${ticketId}/activity`, { token: tokens.managerA });
  assert.equal(managerActivity.status, 200);
  assert.ok(managerActivity.json.activity.some((row) => row.kind === 'assignment'));
  assert.equal((await api(`/api/tickets/${ticketId}/activity`, {
    method: 'POST', token: tokens.managerA, body: { body: 'Manager comment must be denied.' },
  })).status, 403);
  const employeeComment = await api(`/api/tickets/${ticketId}/activity`, {
    method: 'POST', token: tokens.employee1,
    body: { body: 'I need this device for a scheduled meeting.' },
  });
  assert.equal(employeeComment.status, 201);
  assert.ok(employeeComment.json.activity.id);
  assert.ok(Date.parse(employeeComment.json.activity.created_at) > Date.parse(forgedTime));
  assert.equal((await api(`/api/tickets/${ticketId}/activity`, {
    method: 'POST', token: tokens.tech1, body: { body: 'I will investigate this hardware issue.' },
  })).status, 201);
  assert.equal((await api(`/api/tickets/${ticketId}/activity`, { token: tokens.employee1 })).status, 200);
  assert.equal((await api(`/api/tickets/${ticketId}/status`, { method: 'PATCH', token: tokens.tech1, body: { status: 'resolved' } })).status, 200);
  assert.equal((await api(`/api/tickets/${ticketId}/status`, { method: 'PATCH', token: tokens.employee1, body: { status: 'open' } })).status, 200);
  assert.equal((await api(`/api/admin/tickets/${ticketId}`, { method: 'PATCH', token: tokens.admin, body: { assignedTo: created.support1.id } })).status, 400);
  const deniedActivity = await api(`/api/tickets/${ticketId}/activity`, { token: tokens.support1 });
  assert.equal(deniedActivity.status, 200);
  assert.equal(deniedActivity.json.activity.length, 0);
  const lifecycleActivity = await initialEmployeeClient.from('ticket_activity')
    .select('kind,body').eq('ticket_id', ticketId);
  assert.equal(lifecycleActivity.error, null);
  assert.equal(lifecycleActivity.data.filter((row) => row.kind === 'created').length, 1);
  assert.equal(lifecycleActivity.data.filter((row) => row.kind === 'assignment').length, 1);
  for (const status of ['in_progress', 'resolved', 'open']) {
    assert.equal(lifecycleActivity.data.filter((row) => row.kind === 'status' && row.body === `Status changed to ${status}`).length, 1);
  }
  console.log('PASS: Ticket create, generated metadata, claim, comments, manager read-only activity, resolution and reopen');

  // Admin assignment, priority and status changes each log exactly once in the
  // same database transaction as the ticket update.
  assert.equal((await api('/api/admin/teams/assign', {
    method: 'POST', token: tokens.admin,
    body: { managerId: created.managerA.id, memberId: created.support1.id },
  })).status, 201);
  const softwareCreate = await api('/api/tickets', {
    method: 'POST', token: tokens.employee1,
    body: { category: 'software', subject: 'Application fails to launch', description: 'The company application closes immediately after startup.' },
  });
  assert.equal(softwareCreate.status, 201);
  const softwareTicketId = softwareCreate.json.ticket.id;
  createdTicketIds.push(softwareTicketId);
  const adminUpdate = await api(`/api/admin/tickets/${softwareTicketId}`, {
    method: 'PATCH', token: tokens.admin,
    body: { assignedTo: created.support1.id, status: 'in_progress', priority: 'critical' },
  });
  assert.equal(adminUpdate.status, 200);
  const softwareActivity = await initialEmployeeClient.from('ticket_activity')
    .select('kind,body').eq('ticket_id', softwareTicketId);
  assert.equal(softwareActivity.error, null);
  assert.ok(softwareActivity.data.some((row) => row.kind === 'assignment' && row.body === 'Complaint assigned by an administrator'));
  assert.ok(softwareActivity.data.some((row) => row.kind === 'status' && row.body === 'Status changed to in_progress'));
  assert.ok(softwareActivity.data.some((row) => row.kind === 'priority' && row.body === 'Priority changed to critical'));
  assert.equal((await api(`/api/tickets/${softwareTicketId}/activity`, {
    method: 'POST', token: tokens.support1, body: { body: 'I will investigate the software issue.' },
  })).status, 201);
  assert.ok((await api('/api/tickets', { token: tokens.managerA })).json.tickets.some((ticket) => ticket.id === softwareTicketId));

  // Force the assignment activity CHECK constraint to fail with an intentionally
  // oversized test profile name. The ticket UPDATE must roll back with it.
  const longNameEmail = `atomic.${suffix}@example.com`;
  const longNameUsername = `atomic_${suffix}`;
  const { data: longNameAuth, error: longNameAuthError } = await supabaseAdmin.auth.admin.createUser({
    email: longNameEmail, password: tempPassword, email_confirm: true,
  });
  assert.equal(longNameAuthError, null, longNameAuthError?.message);
  createdUserIds.push(longNameAuth.user.id);
  const { error: longNameProfileError } = await supabaseAdmin.from('profiles').insert({
    id: longNameAuth.user.id,
    username: longNameUsername,
    full_name: 'L'.repeat(5000),
    email: longNameEmail,
    role: 'technician',
    is_active: true,
  });
  assert.equal(longNameProfileError, null, longNameProfileError?.message);
  const longNameLogin = await api('/api/auth/login', {
    method: 'POST', body: { username: longNameUsername, password: tempPassword },
  });
  assert.equal(longNameLogin.status, 200);
  const failedLogTicket = await api('/api/tickets', {
    method: 'POST', token: tokens.employee1,
    body: { category: 'hardware', subject: 'Atomic logging check', description: 'This ticket tests rollback when activity insertion fails.' },
  });
  assert.equal(failedLogTicket.status, 201);
  const failedLogTicketId = failedLogTicket.json.ticket.id;
  createdTicketIds.push(failedLogTicketId);
  assert.equal((await api(`/api/tickets/${failedLogTicketId}/claim`, {
    method: 'POST', token: longNameLogin.json.session.access_token,
  })).status, 409);
  const rolledBackTicket = await supabaseAdmin.from('tickets')
    .select('status,assigned_to').eq('id', failedLogTicketId).single();
  assert.equal(rolledBackTicket.error, null);
  assert.equal(rolledBackTicket.data.status, 'open');
  assert.equal(rolledBackTicket.data.assigned_to, null);
  const rolledBackActivity = await supabaseAdmin.from('ticket_activity')
    .select('kind').eq('ticket_id', failedLogTicketId);
  assert.equal(rolledBackActivity.error, null);
  assert.deepEqual(rolledBackActivity.data.map((row) => row.kind), ['created']);
  console.log('PASS: Failed activity insertion rolls back ticket claim atomically');

  for (const key of ['managerA', 'tech1', 'support1', 'employee1']) {
    assert.equal(
      (
        await api('/api/admin/users', {
          method: 'POST',
          token: tokens[key],
          body: {
            username: `unauth_${key}_${suffix}`,
            fullName: 'Unauthorized Attempt',
            email: `unauth.${key}.${suffix}@example.com`,
            temporaryPassword: tempPassword,
            role: 'employee',
          },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await api(`/api/admin/users/${created.employee1.id}`, {
          method: 'PUT',
          token: tokens[key],
          body: { fullName: 'Hacked' },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await api(`/api/admin/users/${created.employee1.id}/reset-password`, {
          method: 'POST',
          token: tokens[key],
          body: { temporaryPassword: resetPassword },
        })
      ).status,
      403
    );
  }
  console.log('PASS: Non-admins blocked (403) from user create, edit, and password reset');

  assert.equal((await api('/api/workspaces/admin', { token: tokens.admin })).status, 200);
  assert.equal((await api('/api/workspaces/manager', { token: tokens.managerA })).status, 200);
  assert.equal((await api('/api/workspaces/technician', { token: tokens.tech1 })).status, 200);
  assert.equal((await api('/api/workspaces/it-support', { token: tokens.support1 })).status, 200);
  assert.equal((await api('/api/workspaces/employee', { token: tokens.employee1 })).status, 200);

  assert.equal((await api('/api/workspaces/admin', { token: tokens.employee1 })).status, 403);
  assert.equal((await api('/api/workspaces/manager', { token: tokens.tech1 })).status, 403);
  assert.equal((await api('/api/workspaces/technician', { token: tokens.support1 })).status, 403);
  assert.equal((await api('/api/workspaces/it-support', { token: tokens.tech1 })).status, 403);
  assert.equal((await api('/api/workspaces/employee', { token: tokens.managerA })).status, 403);
  console.log('PASS: All 5 role workspace boundaries enforced (200 own / 403 others)');

  // 9. Admin edit user + role reassignment cleanup test
  const editRes = await api(`/api/admin/users/${created.tech1.id}`, {
    method: 'PUT',
    token: tokens.admin,
    body: { fullName: 'Tech One Updated', role: 'employee' },
  });
  assert.equal(editRes.status, 200);
  assert.equal(editRes.json.user.full_name, 'Tech One Updated');
  assert.equal(editRes.json.user.role, 'employee');

  const { data: staleAssignments } = await supabaseAdmin
    .from('manager_staff_assignments')
    .select('id')
    .eq('member_id', created.tech1.id);
  assert.equal(staleAssignments.length, 0);

  await api(`/api/admin/users/${created.tech1.id}/role`, {
    method: 'PATCH',
    token: tokens.admin,
    body: { role: 'technician' },
  });
  await api('/api/admin/teams/assign', {
    method: 'POST',
    token: tokens.admin,
    body: { managerId: created.managerA.id, memberId: created.tech1.id },
  });
  console.log('PASS: Admin user edit & stale manager_staff_assignments cleanup verified');

  // 10. Direct Supabase RLS & Grant Policy Tests
  const anonClient = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  assert.ok((await anonClient.from('roles').select('name')).error);
  assert.ok((await anonClient.from('profiles').select('id')).error);

  const empClient = makeScopedClient(tokens.employee1);
  assert.equal((await empClient.from('roles').select('name')).data.length, 5);
  assert.ok(
    (await empClient.from('roles').insert({ name: 'superadmin', display_name: 'S', description: 'N' })).error
  );
  assert.ok(
    (await empClient.from('profiles').update({ role: 'admin' }).eq('id', created.employee1.id)).error
  );

  const managerClient = makeScopedClient(tokens.managerA);
  const managerProfiles = await managerClient.from('profiles').select('id');
  assert.equal(managerProfiles.data.some((profile) => profile.id === created.tech1.id), true);
  assert.equal(managerProfiles.data.some((profile) => profile.id === created.employee1.id), false);
  const managerAssignments = await managerClient.from('manager_staff_assignments').select('member_id');
  assert.equal(managerAssignments.data.some((row) => row.member_id === created.employee1.id), false);
  assert.ok(
    (await empClient.from('profiles').update({ username: 'admin_hijack' }).eq('id', created.employee1.id)).error
  );

  const managerAClient = makeScopedClient(tokens.managerA);
  const { data: mgrVisibleProfiles } = await managerAClient.from('profiles').select('id');
  const mgrVisibleIds = new Set(mgrVisibleProfiles.map((p) => p.id));
  assert.ok(mgrVisibleIds.has(created.managerA.id));
  assert.ok(mgrVisibleIds.has(created.tech1.id));
  assert.ok(!mgrVisibleIds.has(created.tech2.id));
  assert.ok(!mgrVisibleIds.has(created.employee1.id));
  console.log('PASS: RLS policies & grants verified (anon denied, username/role locked, manager scoped)');

  // 11. User self-service password change + Admin password reset
  const pwChange = await api('/api/auth/change-password', {
    method: 'POST',
    token: tokens.employee1,
    body: { currentPassword: tempPassword, newPassword: changedPassword },
  });
  assert.equal(pwChange.status, 200);
  assert.ok(pwChange.json.user.password_changed_at);

  const resetWithoutReauth = await api(`/api/admin/users/${created.employee1.id}/reset-password`, {
    method: 'POST', token: tokens.admin, body: { temporaryPassword: resetPassword },
  });
  assert.equal(resetWithoutReauth.status, 400);
  const resetWrongReauth = await api(`/api/admin/users/${created.employee1.id}/reset-password`, {
    method: 'POST', token: tokens.admin, body: { temporaryPassword: resetPassword, currentPassword: 'Incorrect!Password' },
  });
  assert.equal(resetWrongReauth.status, 401);
  const resetRes = await api(`/api/admin/users/${created.employee1.id}/reset-password`, {
    method: 'POST',
    token: tokens.admin,
    body: { temporaryPassword: resetPassword, currentPassword: adminPassword },
  });
  assert.equal(resetRes.status, 200);
  assert.equal(resetRes.json.temporaryPassword, resetPassword);
  assert.equal(resetRes.json.user.password_changed_at, null);

  assert.equal(
    (
      await api('/api/auth/login', {
        method: 'POST',
        body: { username: created.employee1.username, password: changedPassword },
      })
    ).status,
    401
  );

  const postResetLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { username: created.employee1.username, password: resetPassword },
  });
  assert.equal(postResetLogin.status, 200);
  console.log('PASS: Password change & Admin one-time password reset verified');

  // 12. Logout test
  const logoutRes = await api('/api/auth/logout', {
    method: 'POST',
    token: postResetLogin.json.session.access_token,
  });
  assert.equal(logoutRes.status, 200);
  assert.equal(
    (await api('/api/auth/me', { token: postResetLogin.json.session.access_token })).status,
    401
  );
  console.log('PASS: Logout revoked token (subsequent /api/auth/me returned 401)');

  console.log('\nALL VERIFICATION TESTS PASSED!');
}

runTests()
  .catch((err) => {
    console.error('\nTEST FAILED:', err);
    process.exitCode = 1;
  })
  .finally(cleanup);
