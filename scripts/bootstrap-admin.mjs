import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { createClient } from '@supabase/supabase-js';

function promptHidden(promptText) {
  const input = process.stdin;
  const output = process.stdout;

  if (!input.isTTY || typeof input.setRawMode !== 'function') {
    return Promise.reject(
      new Error('An interactive terminal is required to enter the admin password.')
    );
  }

  readline.emitKeypressEvents(input);

  const wasRaw = input.isRaw;
  const wasPaused = input.isPaused();

  return new Promise((resolve, reject) => {
    let password = '';
    let settled = false;

    const restoreTerminal = () => {
      input.off('keypress', onKeypress);
      if (input.isRaw !== wasRaw) input.setRawMode(wasRaw);
      if (wasPaused) input.pause();
    };

    const finish = (error) => {
      if (settled) return;
      settled = true;
      restoreTerminal();
      output.write('\n');
      if (error) reject(error);
      else resolve(password);
    };

    const onKeypress = (character, key = {}) => {
      if (key.ctrl && (key.name === 'c' || key.name === 'd')) {
        finish(new Error('Admin password prompt cancelled.'));
        return;
      }

      if (key.name === 'return' || key.name === 'enter') {
        finish();
        return;
      }

      if (key.name === 'backspace') {
        password = Array.from(password).slice(0, -1).join('');
        return;
      }

      if (key.ctrl || key.meta || !character || character === '\r' || character === '\n') {
        return;
      }

      password += character;
    };

    input.on('keypress', onKeypress);
    output.write(promptText);

    try {
      input.setRawMode(true);
      input.resume();
    } catch (error) {
      restoreTerminal();
      reject(error);
    }
  });
}

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  const result = {};
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    result[key] = val;
  }
  return result;
}

const rootDir = process.cwd();
const devVars = loadEnvFile(path.join(rootDir, '.dev.vars'));
const dotEnv = loadEnvFile(path.join(rootDir, '.env'));

const supabaseUrl =
  process.env.SUPABASE_URL || devVars.SUPABASE_URL || dotEnv.SUPABASE_URL;
const supabaseServiceRoleKey =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  devVars.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !supabaseServiceRoleKey) {
  console.error(
    'Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY (service-role key must be set in environment or .dev.vars)'
  );
  process.exit(1);
}

const rawEmail = process.argv[2] || process.env.ADMIN_EMAIL;
const rawUsername = process.argv[3] || process.env.ADMIN_USERNAME;
const rawName = process.argv[4] || process.env.ADMIN_FULL_NAME || 'System Administrator';

if (!rawEmail) {
  console.error(
    'Usage: node scripts/bootstrap-admin.mjs <admin-email> [username] [full-name]'
  );
  process.exit(1);
}

const adminEmail = rawEmail.trim().toLowerCase();
const derivedUsername = (rawUsername || adminEmail.split('@')[0])
  .trim()
  .toLowerCase()
  .replace(/[^a-z0-9._-]/g, '');
const adminName = rawName.trim();

if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) {
  console.error('Invalid admin email address.');
  process.exit(1);
}

if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{2,31}$/.test(derivedUsername)) {
  console.error(
    'Invalid username. Provide a 3-32 character username starting with a letter/number (letters, numbers, ., _, -).'
  );
  process.exit(1);
}

if (adminName.length < 2 || adminName.length > 120) {
  console.error('Admin full name must be between 2 and 120 characters.');
  process.exit(1);
}

const supabaseAdmin = createClient(supabaseUrl, supabaseServiceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function rollbackAuthUser(userId) {
  const { error: deleteErr } = await supabaseAdmin.auth.admin.deleteUser(userId);
  if (deleteErr) {
    console.error(
      `CRITICAL: Failed to roll back orphaned auth user ${userId}: ${deleteErr.message}`
    );
    return false;
  }
  return true;
}

async function run() {
  let adminPassword = '';

  try {
    adminPassword = await promptHidden('Admin password (input hidden): ');
    if (adminPassword.length < 8 || adminPassword.length > 128) {
      console.error('Admin password must be between 8 and 128 characters long.');
      process.exitCode = 1;
      return;
    }

    const { data: existingProfile, error: lookupErr } = await supabaseAdmin
      .from('profiles')
      .select('id, username, email, role')
      .ilike('email', adminEmail)
      .maybeSingle();

    if (lookupErr) {
      console.error('Failed to query public.profiles (did you run SQL migrations?):', lookupErr.message);
      process.exitCode = 1;
      return;
    }

    if (existingProfile) {
      if (existingProfile.role !== 'admin') {
        console.error(
          `Refusing bootstrap: ${existingProfile.email} already exists with role "${existingProfile.role}".`
        );
        process.exitCode = 1;
        return;
      }
      console.log(
        `Admin profile already exists for @${existingProfile.username} (${existingProfile.email}).`
      );
      return;
    }

    const usernameLikePattern = derivedUsername.replace(/[\\%_]/g, '\\$&');
    const { data: existingUsername, error: usernameLookupErr } = await supabaseAdmin
      .from('profiles')
      .select('id')
      .ilike('username', usernameLikePattern)
      .maybeSingle();

    if (usernameLookupErr) {
      console.error('Failed to check username availability:', usernameLookupErr.message);
      process.exitCode = 1;
      return;
    }

    if (existingUsername) {
      console.error(`Username "${derivedUsername}" is already taken.`);
      process.exitCode = 1;
      return;
    }

    const { data: created, error: authErr } = await supabaseAdmin.auth.admin.createUser({
      email: adminEmail,
      password: adminPassword,
      email_confirm: true,
      user_metadata: { full_name: adminName, username: derivedUsername },
    });

    if (authErr || !created.user) {
      console.error('Failed to create admin auth user:', authErr?.message ?? 'Unknown error');
      process.exitCode = 1;
      return;
    }

    const { error: profileErr } = await supabaseAdmin.from('profiles').insert({
      id: created.user.id,
      username: derivedUsername,
      full_name: adminName,
      email: adminEmail,
      role: 'admin',
      is_active: true,
    });

    if (profileErr) {
      const rolledBack = await rollbackAuthUser(created.user.id);
      console.error(
        `Failed to insert admin profile (${profileErr.message}). Auth user rollback ${
          rolledBack ? 'succeeded' : 'FAILED'
        }.`
      );
      process.exitCode = 1;
      return;
    }

    console.log(
      `Initial admin account created successfully: username="@${derivedUsername}", email="${adminEmail}".`
    );
  } catch (err) {
    console.error('Unexpected error during admin bootstrap:', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  } finally {
    adminPassword = '';
  }
}

void run();
