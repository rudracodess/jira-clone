import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Env } from '../types';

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
