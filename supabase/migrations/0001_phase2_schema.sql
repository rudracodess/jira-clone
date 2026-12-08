-- Phase 2: Core Identity, Roles, Profiles, and Manager-Staff Assignments Schema
-- Run this migration first in Supabase SQL Editor or via Supabase CLI.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Predefined Application Roles
CREATE TABLE IF NOT EXISTS public.roles (
  name text PRIMARY KEY,
  display_name text NOT NULL,
  description text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.roles (name, display_name, description)
VALUES
  ('admin', 'Admin', 'Full system administration, user provisioning, and team assignment'),
  ('manager', 'Manager', 'Read-only monitoring of assigned technicians and IT Support staff'),
  ('technician', 'Technician', 'Handles hardware-related complaints and resolution workflow'),
  ('it_support', 'IT Support', 'Handles software-related complaints and resolution workflow'),
  ('employee', 'Employee', 'Submits complaints, tracks progress, comments, and reopens tickets')
ON CONFLICT (name) DO NOTHING;

-- 2. User Profiles linked 1:1 to Supabase Auth users
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text NOT NULL CHECK (char_length(trim(full_name)) >= 2),
  email text NOT NULL CHECK (position('@' in email) > 1),
  role text NOT NULL REFERENCES public.roles(name),
  is_active boolean NOT NULL DEFAULT true,
  password_changed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_email_lower
  ON public.profiles (lower(email));

CREATE INDEX IF NOT EXISTS idx_profiles_role
  ON public.profiles (role);

CREATE INDEX IF NOT EXISTS idx_profiles_is_active
  ON public.profiles (is_active);

-- 3. Optional Manager -> Staff (Technician / IT Support) Assignments
CREATE TABLE IF NOT EXISTS public.manager_staff_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  manager_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  assigned_by uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_manager_staff_assignment UNIQUE (manager_id, member_id),
  CONSTRAINT chk_manager_not_self CHECK (manager_id <> member_id)
);

CREATE INDEX IF NOT EXISTS idx_manager_staff_manager_id
  ON public.manager_staff_assignments (manager_id);

CREATE INDEX IF NOT EXISTS idx_manager_staff_member_id
  ON public.manager_staff_assignments (member_id);

-- 4. Automatic updated_at trigger
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_manager_staff_updated_at ON public.manager_staff_assignments;
CREATE TRIGGER trg_manager_staff_updated_at
  BEFORE UPDATE ON public.manager_staff_assignments
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 5. Enforce valid role pairing on manager_staff_assignments
CREATE OR REPLACE FUNCTION public.validate_manager_staff_roles()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_manager_role text;
  v_member_role text;
BEGIN
  SELECT role INTO v_manager_role FROM public.profiles WHERE id = NEW.manager_id;
  IF v_manager_role IS DISTINCT FROM 'manager' THEN
    RAISE EXCEPTION 'manager_id (%) must have role manager', NEW.manager_id
      USING ERRCODE = '23514';
  END IF;

  SELECT role INTO v_member_role FROM public.profiles WHERE id = NEW.member_id;
  IF v_member_role IS NULL OR v_member_role NOT IN ('technician', 'it_support') THEN
    RAISE EXCEPTION 'member_id (%) must have role technician or it_support', NEW.member_id
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_manager_staff_roles ON public.manager_staff_assignments;
CREATE TRIGGER trg_validate_manager_staff_roles
  BEFORE INSERT OR UPDATE OF manager_id, member_id ON public.manager_staff_assignments
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_manager_staff_roles();

-- 6. Automatically remove invalid manager_staff_assignments when a profile's role changes
CREATE OR REPLACE FUNCTION public.cleanup_invalid_manager_staff_assignments()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.role = 'manager' AND NEW.role IS DISTINCT FROM 'manager' THEN
    DELETE FROM public.manager_staff_assignments
    WHERE manager_id = NEW.id;
  END IF;

  IF OLD.role IN ('technician', 'it_support')
     AND (NEW.role IS NULL OR NEW.role NOT IN ('technician', 'it_support')) THEN
    DELETE FROM public.manager_staff_assignments
    WHERE member_id = NEW.id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_cleanup_invalid_manager_staff_assignments ON public.profiles;
CREATE TRIGGER trg_cleanup_invalid_manager_staff_assignments
  AFTER UPDATE OF role ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.cleanup_invalid_manager_staff_assignments();
