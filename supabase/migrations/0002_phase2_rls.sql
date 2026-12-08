-- Phase 2: Row Level Security (RLS), Least-Privilege Grants & Privilege-Escalation Guards
-- Run after 0001_phase2_schema.sql.

-- 1. SECURITY DEFINER helper functions (prevents recursive RLS lookups on profiles)
-- Note: Roles are read strictly from public.profiles (never from mutable JWT user_metadata).
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT role INTO v_role
  FROM public.profiles
  WHERE id = auth.uid() AND is_active = true;

  RETURN v_role;
END;
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(public.current_user_role() = 'admin', false);
$$;

CREATE OR REPLACE FUNCTION public.is_manager_of(target_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.manager_staff_assignments msa
    WHERE msa.manager_id = auth.uid()
      AND msa.member_id = target_user_id
  );
$$;

-- Lock down function execution grants
REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_manager_of(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_manager_of(uuid) TO authenticated, service_role;

-- 2. Trigger preventing non-admins from changing privileged profile columns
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
       OR NEW.role IS DISTINCT FROM OLD.role
       OR NEW.is_active IS DISTINCT FROM OLD.is_active
       OR NEW.email IS DISTINCT FROM OLD.email
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.password_changed_at IS DISTINCT FROM OLD.password_changed_at THEN
      RAISE EXCEPTION 'Only administrators may modify id, role, account status, email, or created_at'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_non_admin_profile_privilege_change ON public.profiles;
CREATE TRIGGER trg_prevent_non_admin_profile_privilege_change
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_non_admin_profile_privilege_change();

-- Revoke direct execution of trigger functions from API roles
REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.validate_manager_staff_roles() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cleanup_invalid_manager_staff_assignments() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prevent_non_admin_profile_privilege_change() FROM PUBLIC, anon, authenticated;

-- 3. Explicit least-privilege PostgreSQL table grants
REVOKE ALL ON TABLE public.roles FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.profiles FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.manager_staff_assignments FROM PUBLIC, anon, authenticated;

-- roles: strictly read-only for authenticated users; writes only via service_role / migrations
GRANT SELECT ON TABLE public.roles TO authenticated;
GRANT ALL ON TABLE public.roles TO service_role;

-- profiles & manager_staff_assignments: authenticated access governed by RLS + triggers
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.profiles TO authenticated;
GRANT ALL ON TABLE public.profiles TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.manager_staff_assignments TO authenticated;
GRANT ALL ON TABLE public.manager_staff_assignments TO service_role;

-- 4. Enable Row Level Security on all tables
ALTER TABLE public.roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.manager_staff_assignments ENABLE ROW LEVEL SECURITY;

-- 5. RLS Policies: public.roles (read-only for authenticated users; no write policies)
DROP POLICY IF EXISTS "Authenticated users can read roles" ON public.roles;
CREATE POLICY "Authenticated users can read roles"
  ON public.roles
  FOR SELECT
  TO authenticated
  USING (true);

-- 6. RLS Policies: public.profiles
DROP POLICY IF EXISTS "Admins can view all profiles" ON public.profiles;
CREATE POLICY "Admins can view all profiles"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;
CREATE POLICY "Users can view own profile"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (id = auth.uid());

DROP POLICY IF EXISTS "Managers can view assigned staff profiles" ON public.profiles;
CREATE POLICY "Managers can view assigned staff profiles"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (
    public.current_user_role() = 'manager'
    AND public.is_manager_of(id)
  );

DROP POLICY IF EXISTS "Only admins can insert profiles" ON public.profiles;
CREATE POLICY "Only admins can insert profiles"
  ON public.profiles
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins can update any profile" ON public.profiles;
CREATE POLICY "Admins can update any profile"
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Users can update own safe profile fields" ON public.profiles;
CREATE POLICY "Users can update own safe profile fields"
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (id = auth.uid() AND is_active = true)
  WITH CHECK (id = auth.uid() AND is_active = true);

DROP POLICY IF EXISTS "Only admins can delete profiles" ON public.profiles;
CREATE POLICY "Only admins can delete profiles"
  ON public.profiles
  FOR DELETE
  TO authenticated
  USING (public.is_admin());

-- 7. RLS Policies: public.manager_staff_assignments
DROP POLICY IF EXISTS "Admins can view all team assignments" ON public.manager_staff_assignments;
CREATE POLICY "Admins can view all team assignments"
  ON public.manager_staff_assignments
  FOR SELECT
  TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "Managers can view own team assignments" ON public.manager_staff_assignments;
CREATE POLICY "Managers can view own team assignments"
  ON public.manager_staff_assignments
  FOR SELECT
  TO authenticated
  USING (
    public.current_user_role() = 'manager'
    AND manager_id = auth.uid()
  );

DROP POLICY IF EXISTS "Assigned staff can view own assignment" ON public.manager_staff_assignments;
CREATE POLICY "Assigned staff can view own assignment"
  ON public.manager_staff_assignments
  FOR SELECT
  TO authenticated
  USING (member_id = auth.uid());

DROP POLICY IF EXISTS "Only admins can insert team assignments" ON public.manager_staff_assignments;
CREATE POLICY "Only admins can insert team assignments"
  ON public.manager_staff_assignments
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Only admins can update team assignments" ON public.manager_staff_assignments;
CREATE POLICY "Only admins can update team assignments"
  ON public.manager_staff_assignments
  FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Only admins can delete team assignments" ON public.manager_staff_assignments;
CREATE POLICY "Only admins can delete team assignments"
  ON public.manager_staff_assignments
  FOR DELETE
  TO authenticated
  USING (public.is_admin());
