-- Phase A: Add unique username support to public.profiles (non-destructive)
-- Preserves existing records, foreign keys, RLS policies, and role assignments.
-- Review before executing in Supabase SQL Editor.

-- 1. Add nullable username column first so existing rows can be backfilled safely
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS username text;

-- 2. Validate fallback UUIDs against pre-existing usernames, then backfill deterministically
--    - Normal email-derived candidates are capped at 24 characters (length 3..24).
--    - Fallback usernames always use the complete 32-character hyphenless UUID (length 32),
--      making collisions between normal backfilled usernames and UUID fallbacks impossible.
--    - If any fallback UUID collides with an existing non-null username (case-insensitive),
--      the migration aborts via RAISE EXCEPTION rather than using a probabilistic fallback.
DO $$
DECLARE
  v_conflict_id uuid;
  v_conflict_fallback text;
  v_conflict_existing_id uuid;
BEGIN
  WITH cleaned AS (
    SELECT
      id,
      left(
        regexp_replace(lower(split_part(email, '@', 1)), '[^a-z0-9._-]', '', 'g'),
        24
      ) AS candidate
    FROM public.profiles
    WHERE username IS NULL
  ),
  ranked AS (
    SELECT
      id,
      candidate,
      row_number() OVER (PARTITION BY candidate ORDER BY id) AS rn
    FROM cleaned
  ),
  needs_fallback AS (
    SELECT
      r.id,
      replace(r.id::text, '-', '') AS fallback_username
    FROM ranked r
    WHERE NOT COALESCE(
      (
        r.rn = 1
        AND r.candidate IS NOT NULL
        AND r.candidate ~ '^[a-z0-9][a-z0-9._-]{2,23}$'
        AND NOT EXISTS (
          SELECT 1
          FROM public.profiles existing
          WHERE existing.username IS NOT NULL
            AND lower(existing.username) = lower(r.candidate)
        )
      ),
      FALSE
    )
  )
  SELECT nf.id, nf.fallback_username, existing.id
  INTO v_conflict_id, v_conflict_fallback, v_conflict_existing_id
  FROM needs_fallback nf
  JOIN public.profiles existing
    ON existing.id <> nf.id
   AND existing.username IS NOT NULL
   AND lower(existing.username) = lower(nf.fallback_username)
  LIMIT 1;

  IF v_conflict_id IS NOT NULL THEN
    RAISE EXCEPTION
      'Migration aborted: fallback UUID username "%" for profile % collides with existing username on profile %',
      v_conflict_fallback,
      v_conflict_id,
      v_conflict_existing_id
      USING ERRCODE = '23505';
  END IF;

  WITH cleaned AS (
    SELECT
      id,
      left(
        regexp_replace(lower(split_part(email, '@', 1)), '[^a-z0-9._-]', '', 'g'),
        24
      ) AS candidate
    FROM public.profiles
    WHERE username IS NULL
  ),
  ranked AS (
    SELECT
      id,
      candidate,
      row_number() OVER (PARTITION BY candidate ORDER BY id) AS rn
    FROM cleaned
  ),
  resolved AS (
    SELECT
      r.id,
      CASE
        WHEN COALESCE(
          (
            r.rn = 1
            AND r.candidate IS NOT NULL
            AND r.candidate ~ '^[a-z0-9][a-z0-9._-]{2,23}$'
            AND NOT EXISTS (
              SELECT 1
              FROM public.profiles existing
              WHERE existing.username IS NOT NULL
                AND lower(existing.username) = lower(r.candidate)
            )
          ),
          FALSE
        )
          THEN r.candidate
        ELSE replace(r.id::text, '-', '')
      END AS final_username
    FROM ranked r
  )
  UPDATE public.profiles p
  SET username = res.final_username
  FROM resolved res
  WHERE p.id = res.id
    AND p.username IS NULL;
END $$;

-- 3. Enforce NOT NULL, format constraint, and case-insensitive uniqueness
ALTER TABLE public.profiles
  ALTER COLUMN username SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_profiles_username_format'
      AND conrelid = 'public.profiles'::regclass
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT chk_profiles_username_format
      CHECK (username ~ '^[a-zA-Z0-9][a-zA-Z0-9._-]{2,31}$');
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_username_lower
  ON public.profiles (lower(username));

-- 4. Protect username alongside privileged columns against non-admin self-modification
CREATE OR REPLACE FUNCTION public.prevent_non_admin_profile_privilege_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- auth.uid() is NULL for service_role / postgres administrative SQL sessions.
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.username IS DISTINCT FROM OLD.username
       OR NEW.role IS DISTINCT FROM OLD.role
       OR NEW.is_active IS DISTINCT FROM OLD.is_active
       OR NEW.email IS DISTINCT FROM OLD.email
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.password_changed_at IS DISTINCT FROM OLD.password_changed_at THEN
      RAISE EXCEPTION 'Only administrators may modify id, username, role, account status, email, created_at, or password_changed_at'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_non_admin_profile_privilege_change() FROM PUBLIC, anon, authenticated;

-- 5. Idempotently ensure the BEFORE UPDATE trigger on public.profiles exists (never duplicate)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgname = 'trg_prevent_non_admin_profile_privilege_change'
      AND tgrelid = 'public.profiles'::regclass
      AND NOT tgisinternal
  ) THEN
    CREATE TRIGGER trg_prevent_non_admin_profile_privilege_change
      BEFORE UPDATE ON public.profiles
      FOR EACH ROW
      EXECUTE FUNCTION public.prevent_non_admin_profile_privilege_change();
  END IF;
END $$;
