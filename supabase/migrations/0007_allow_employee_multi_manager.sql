-- Allow employees to be assigned to multiple managers (matching technicians and IT support)
DROP TRIGGER IF EXISTS trg_prevent_employee_multi_manager_role_change ON public.profiles;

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

  IF v_member_role NOT IN ('employee', 'technician', 'it_support') OR v_member_active IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'member_id (%) must reference an active Employee, Technician, or IT Support user', NEW.member_id
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;
