-- Phase 3: enforce Employee single-Manager assignment and assignment audit integrity.
-- This migration preserves existing assignment rows and refuses to proceed if
-- current Employee assignments already violate the new one-Manager rule.

DO $$
BEGIN
  IF EXISTS (
    SELECT msa.member_id
    FROM public.manager_staff_assignments msa
    JOIN public.profiles member_profile ON member_profile.id = msa.member_id
    WHERE member_profile.role = 'employee'
    GROUP BY msa.member_id
    HAVING COUNT(DISTINCT msa.manager_id) > 1
  ) THEN
    RAISE EXCEPTION
      'Phase 3 migration stopped: one or more Employees are assigned to multiple Managers. Review and resolve those assignments before retrying.';
  END IF;
END;
$$;

-- Lock the target profile row before checking an Employee's existing assignments.
-- This serializes concurrent assignment attempts for the same Employee, while
-- allowing Technicians and IT Support staff to be assigned to multiple Managers.
CREATE OR REPLACE FUNCTION public.validate_manager_staff_roles()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_manager_role text;
  v_manager_active boolean;
  v_member_role text;
  v_member_active boolean;
  v_employee_already_assigned boolean;
BEGIN
  SELECT role, is_active
    INTO v_manager_role, v_manager_active
    FROM public.profiles
    WHERE id = NEW.manager_id
    FOR UPDATE;

  IF v_manager_role IS DISTINCT FROM 'manager' OR v_manager_active IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'manager_id (%) must reference an active Manager', NEW.manager_id
      USING ERRCODE = '23514';
  END IF;

  SELECT role, is_active
    INTO v_member_role, v_member_active
    FROM public.profiles
    WHERE id = NEW.member_id
    FOR UPDATE;

  IF v_member_role IS NULL OR v_member_role NOT IN ('employee', 'technician', 'it_support') THEN
    RAISE EXCEPTION 'member_id (%) must reference an Employee, Technician, or IT Support user', NEW.member_id
      USING ERRCODE = '23514';
  END IF;

  IF v_member_active IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'member_id (%) must reference an active user', NEW.member_id
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'INSERT'
     AND auth.uid() IS NOT NULL
     AND NEW.assigned_by IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'assigned_by must match the authenticated administrator'
      USING ERRCODE = '42501';
  END IF;

  IF v_member_role = 'employee' THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.manager_staff_assignments msa
      WHERE msa.member_id = NEW.member_id
        AND (TG_OP = 'INSERT' OR msa.id IS DISTINCT FROM NEW.id)
    )
    INTO v_employee_already_assigned;

    IF v_employee_already_assigned THEN
      RAISE EXCEPTION 'An Employee may be assigned to only one Manager'
        USING ERRCODE = '23505';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.validate_manager_staff_roles() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.prevent_manager_assignment_audit_rewrite()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.assigned_by IS DISTINCT FROM OLD.assigned_by THEN
    RAISE EXCEPTION 'assigned_by is immutable after an assignment is created'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_manager_assignment_audit_rewrite() FROM PUBLIC, anon, authenticated;

-- Keep assignment rows valid when a staff profile changes to a non-staff role.
-- This extends the existing cleanup behavior to Employees added by Phase 3.
CREATE OR REPLACE FUNCTION public.cleanup_invalid_manager_staff_assignments()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.role = 'manager' AND NEW.role IS DISTINCT FROM 'manager' THEN
    DELETE FROM public.manager_staff_assignments WHERE manager_id = NEW.id;
  END IF;

  IF OLD.role IN ('employee', 'technician', 'it_support')
     AND NEW.role NOT IN ('employee', 'technician', 'it_support') THEN
    DELETE FROM public.manager_staff_assignments WHERE member_id = NEW.id;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_invalid_manager_staff_assignments() FROM PUBLIC, anon, authenticated;

-- A Technician or IT Support user may have multiple Manager assignments. Do
-- not let such a profile become an Employee while those assignments exist;
-- reject the profile update rather than deleting or rewriting assignments.
CREATE OR REPLACE FUNCTION public.prevent_employee_multi_manager_role_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_manager_count bigint;
BEGIN
  IF OLD.role IS DISTINCT FROM 'employee' AND NEW.role = 'employee' THEN
    SELECT COUNT(DISTINCT manager_id)
      INTO v_manager_count
      FROM public.manager_staff_assignments
      WHERE member_id = NEW.id;

    IF v_manager_count > 1 THEN
      RAISE EXCEPTION
        'Role change rejected: this user is assigned to % Managers; remove or reassign memberships until only one remains before changing the role to Employee.',
        v_manager_count
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_employee_multi_manager_role_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_prevent_employee_multi_manager_role_change
  ON public.profiles;
CREATE TRIGGER trg_prevent_employee_multi_manager_role_change
  BEFORE UPDATE OF role ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_employee_multi_manager_role_change();

DROP TRIGGER IF EXISTS trg_prevent_manager_assignment_audit_rewrite
  ON public.manager_staff_assignments;
CREATE TRIGGER trg_prevent_manager_assignment_audit_rewrite
  BEFORE UPDATE OF assigned_by ON public.manager_staff_assignments
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_manager_assignment_audit_rewrite();

-- An authenticated Admin must be recorded as the assigner. The API also sets
-- assigned_by from the verified token; this policy protects direct REST calls.
DROP POLICY IF EXISTS "Only admins can insert team assignments"
  ON public.manager_staff_assignments;
CREATE POLICY "Only admins can insert team assignments"
  ON public.manager_staff_assignments
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin() AND assigned_by = auth.uid());
