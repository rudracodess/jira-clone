-- Ticket lifecycle, authorization, and atomic activity history.

CREATE TABLE public.tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  requester_id uuid NOT NULL REFERENCES public.profiles(id),
  category text NOT NULL CHECK (category IN ('hardware','software')),
  subject text NOT NULL CHECK (char_length(trim(subject)) BETWEEN 4 AND 160),
  description text NOT NULL CHECK (char_length(trim(description)) BETWEEN 10 AND 10000),
  priority text NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high','critical')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','resolved','closed')),
  assigned_to uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  CHECK ((status IN ('resolved','closed') AND resolved_at IS NOT NULL)
      OR (status NOT IN ('resolved','closed') AND resolved_at IS NULL))
);
CREATE INDEX tickets_requester_created_idx ON public.tickets(requester_id, created_at DESC);
CREATE INDEX tickets_assignee_status_idx ON public.tickets(assigned_to, status, updated_at DESC);
CREATE INDEX tickets_category_status_idx ON public.tickets(category, status, created_at DESC);

CREATE TABLE public.ticket_activity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES public.tickets(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES public.profiles(id),
  kind text NOT NULL CHECK (kind IN ('comment','status','assignment','created','priority')),
  body text NOT NULL CHECK (char_length(trim(body)) BETWEEN 1 AND 5000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ticket_activity_ticket_created_idx ON public.ticket_activity(ticket_id, created_at);

-- The database owns ticket identity and creation timestamps, including direct
-- authenticated inserts that bypass the application API.
CREATE OR REPLACE FUNCTION public.prepare_ticket_insert()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.id := gen_random_uuid();
  NEW.created_at := now();
  NEW.updated_at := NEW.created_at;
  IF NEW.status IN ('resolved','closed') THEN
    NEW.resolved_at := NEW.created_at;
  ELSE
    NEW.resolved_at := NULL;
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.prepare_ticket_insert() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_prepare_ticket_insert BEFORE INSERT ON public.tickets
FOR EACH ROW EXECUTE FUNCTION public.prepare_ticket_insert();

CREATE OR REPLACE FUNCTION public.set_ticket_updated_at()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.id := OLD.id;
  NEW.ticket_number := OLD.ticket_number;
  NEW.created_at := OLD.created_at;
  NEW.updated_at := now();
  IF NEW.status IN ('resolved','closed') THEN
    NEW.resolved_at := COALESCE(OLD.resolved_at, now());
  ELSE
    NEW.resolved_at := NULL;
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.set_ticket_updated_at() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_tickets_updated_at BEFORE UPDATE ON public.tickets
FOR EACH ROW EXECUTE FUNCTION public.set_ticket_updated_at();

CREATE OR REPLACE FUNCTION public.enforce_ticket_update_rules()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_role text := public.current_user_role();
BEGIN
  IF v_role = 'admin' THEN RETURN NEW; END IF;
  IF v_role = 'employee' THEN
    IF OLD.requester_id = auth.uid() AND OLD.status IN ('resolved','closed') AND NEW.status = 'open'
       AND NEW.requester_id = OLD.requester_id AND NEW.category = OLD.category
       AND NEW.subject = OLD.subject AND NEW.description = OLD.description
       AND NEW.priority = OLD.priority AND NEW.assigned_to IS NOT DISTINCT FROM OLD.assigned_to
       AND NEW.ticket_number = OLD.ticket_number AND NEW.created_at = OLD.created_at THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Employees may only reopen their resolved complaints' USING ERRCODE = '42501';
  END IF;
  IF v_role IN ('technician','it_support') THEN
    IF (OLD.category = 'hardware' AND v_role <> 'technician') OR (OLD.category = 'software' AND v_role <> 'it_support') THEN
      RAISE EXCEPTION 'Ticket category does not match staff role' USING ERRCODE = '42501';
    END IF;
    IF OLD.assigned_to IS NULL AND NEW.assigned_to = auth.uid() AND NEW.status = 'in_progress'
       AND OLD.status IN ('open','in_progress')
       AND NEW.requester_id = OLD.requester_id AND NEW.category = OLD.category
       AND NEW.subject = OLD.subject AND NEW.description = OLD.description
       AND NEW.priority = OLD.priority AND NEW.ticket_number = OLD.ticket_number
       AND NEW.created_at = OLD.created_at THEN RETURN NEW; END IF;
    IF OLD.assigned_to = auth.uid() AND NEW.assigned_to = OLD.assigned_to
       AND NEW.status IN ('in_progress','resolved','closed')
       AND NEW.requester_id = OLD.requester_id AND NEW.category = OLD.category
       AND NEW.subject = OLD.subject AND NEW.description = OLD.description
       AND NEW.priority = OLD.priority AND NEW.ticket_number = OLD.ticket_number
       AND NEW.created_at = OLD.created_at THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Staff may only claim or update tickets assigned to themselves' USING ERRCODE = '42501';
  END IF;
  RAISE EXCEPTION 'Ticket update not permitted' USING ERRCODE = '42501';
END; $$;
REVOKE ALL ON FUNCTION public.enforce_ticket_update_rules() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_enforce_ticket_update_rules BEFORE UPDATE ON public.tickets
FOR EACH ROW EXECUTE FUNCTION public.enforce_ticket_update_rules();

CREATE OR REPLACE FUNCTION public.validate_ticket_assignee()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_role text; v_active boolean;
BEGIN
  IF NEW.assigned_to IS NULL THEN RETURN NEW; END IF;
  SELECT role, is_active INTO v_role, v_active FROM public.profiles WHERE id = NEW.assigned_to;
  IF v_active IS DISTINCT FROM true
     OR (NEW.category = 'hardware' AND v_role IS DISTINCT FROM 'technician')
     OR (NEW.category = 'software' AND v_role IS DISTINCT FROM 'it_support') THEN
    RAISE EXCEPTION 'Assignee must be an active member of the matching support category' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.validate_ticket_assignee() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_validate_ticket_assignee BEFORE INSERT OR UPDATE OF assigned_to, category ON public.tickets
FOR EACH ROW EXECUTE FUNCTION public.validate_ticket_assignee();

-- This AFTER trigger writes state-change activity in the same transaction as
-- the ticket update. If any activity insert fails, the mutation rolls back.
CREATE OR REPLACE FUNCTION public.record_ticket_update_activity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_role text := public.current_user_role();
  v_actor_id uuid := auth.uid();
  v_actor_name text;
BEGIN
  IF v_actor_id IS NULL AND (
       NEW.assigned_to IS DISTINCT FROM OLD.assigned_to
       OR NEW.status IS DISTINCT FROM OLD.status
       OR NEW.priority IS DISTINCT FROM OLD.priority
     ) THEN
    RAISE EXCEPTION 'Authenticated actor required for ticket changes' USING ERRCODE = '42501';
  END IF;

  IF v_actor_id IS NOT NULL THEN
    SELECT full_name INTO v_actor_name FROM public.profiles
    WHERE id = v_actor_id AND is_active = true;
  END IF;

  IF NEW.assigned_to IS DISTINCT FROM OLD.assigned_to THEN
    IF v_role = 'admin' THEN
      INSERT INTO public.ticket_activity(ticket_id, actor_id, kind, body)
      VALUES (NEW.id, v_actor_id, 'assignment',
        CASE WHEN NEW.assigned_to IS NULL
          THEN 'Assignment removed by an administrator'
          ELSE 'Complaint assigned by an administrator' END);
    ELSIF OLD.assigned_to IS NULL AND NEW.assigned_to = v_actor_id
       AND ((v_role = 'technician' AND NEW.category = 'hardware')
         OR (v_role = 'it_support' AND NEW.category = 'software')) THEN
      INSERT INTO public.ticket_activity(ticket_id, actor_id, kind, body)
      VALUES (NEW.id, v_actor_id, 'assignment', 'Claimed by ' || v_actor_name);
    ELSE
      RAISE EXCEPTION 'Unauthorized ticket assignment change' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.ticket_activity(ticket_id, actor_id, kind, body)
    VALUES (NEW.id, v_actor_id, 'status', 'Status changed to ' || NEW.status);
  END IF;

  IF NEW.priority IS DISTINCT FROM OLD.priority THEN
    IF v_role <> 'admin' THEN
      RAISE EXCEPTION 'Only administrators may change priority' USING ERRCODE = '42501';
    END IF;
    INSERT INTO public.ticket_activity(ticket_id, actor_id, kind, body)
    VALUES (NEW.id, v_actor_id, 'priority', 'Priority changed to ' || NEW.priority);
  END IF;

  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.record_ticket_update_activity() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_record_ticket_update_activity AFTER UPDATE ON public.tickets
FOR EACH ROW EXECUTE FUNCTION public.record_ticket_update_activity();

ALTER TABLE public.tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ticket_activity ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tickets, public.ticket_activity FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.tickets TO authenticated;
GRANT SELECT ON public.ticket_activity TO authenticated;
GRANT ALL ON public.tickets, public.ticket_activity TO service_role;

-- Managers may inspect only active, assigned Technician and IT Support users.
CREATE OR REPLACE FUNCTION public.is_manager_of_support_staff(target_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.manager_staff_assignments msa
    JOIN public.profiles manager_profile
      ON manager_profile.id = msa.manager_id
     AND manager_profile.role = 'manager'
     AND manager_profile.is_active = true
    JOIN public.profiles p ON p.id = msa.member_id
    WHERE msa.manager_id = auth.uid() AND msa.member_id = target_user_id
      AND p.is_active = true AND p.role IN ('technician','it_support')
  );
$$;
REVOKE ALL ON FUNCTION public.is_manager_of_support_staff(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_manager_of_support_staff(uuid) TO authenticated, service_role;

-- Preserve the legacy signature while narrowing its result to support staff.
CREATE OR REPLACE FUNCTION public.is_manager_of(target_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.is_manager_of_support_staff(target_user_id);
$$;

CREATE POLICY tickets_admin_read ON public.tickets FOR SELECT TO authenticated
  USING (public.is_admin());
CREATE POLICY tickets_admin_insert ON public.tickets FOR INSERT TO authenticated
  WITH CHECK (public.is_admin());
CREATE POLICY tickets_admin_update ON public.tickets FOR UPDATE TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY tickets_requester_read ON public.tickets FOR SELECT TO authenticated
  USING (requester_id = auth.uid());
CREATE POLICY tickets_requester_create ON public.tickets FOR INSERT TO authenticated
  WITH CHECK (requester_id = auth.uid() AND public.current_user_role() = 'employee'
    AND assigned_to IS NULL AND status = 'open');
CREATE POLICY tickets_requester_reopen ON public.tickets FOR UPDATE TO authenticated
  USING (requester_id = auth.uid() AND status IN ('resolved','closed'))
  WITH CHECK (requester_id = auth.uid() AND status = 'open');
CREATE POLICY tickets_staff_read ON public.tickets FOR SELECT TO authenticated
  USING (
    (category = 'hardware' AND public.current_user_role() = 'technician'
      AND (assigned_to = auth.uid() OR (assigned_to IS NULL AND status IN ('open','in_progress'))))
    OR
    (category = 'software' AND public.current_user_role() = 'it_support'
      AND (assigned_to = auth.uid() OR (assigned_to IS NULL AND status IN ('open','in_progress'))))
  );
CREATE POLICY tickets_staff_update ON public.tickets FOR UPDATE TO authenticated
  USING (
    ((category = 'hardware' AND public.current_user_role() = 'technician')
      OR (category = 'software' AND public.current_user_role() = 'it_support'))
    AND (assigned_to = auth.uid() OR (assigned_to IS NULL AND status IN ('open','in_progress')))
  )
  WITH CHECK (
    ((category = 'hardware' AND public.current_user_role() = 'technician')
      OR (category = 'software' AND public.current_user_role() = 'it_support'))
    AND assigned_to = auth.uid()
  );
CREATE POLICY tickets_manager_read ON public.tickets FOR SELECT TO authenticated
  USING (assigned_to IS NOT NULL AND public.current_user_role() = 'manager'
    AND public.is_manager_of_support_staff(assigned_to));

DROP POLICY IF EXISTS "Managers can view assigned staff profiles" ON public.profiles;
CREATE POLICY "Managers can view assigned support staff profiles"
  ON public.profiles FOR SELECT TO authenticated
  USING (public.current_user_role() = 'manager' AND public.is_manager_of_support_staff(id));
DROP POLICY IF EXISTS "Managers can view own team assignments" ON public.manager_staff_assignments;
CREATE POLICY "Managers can view assigned support team rows"
  ON public.manager_staff_assignments FOR SELECT TO authenticated
  USING (public.current_user_role() = 'manager' AND manager_id = auth.uid()
    AND public.is_manager_of_support_staff(member_id));

CREATE POLICY ticket_activity_admin_read ON public.ticket_activity FOR SELECT TO authenticated
  USING (public.is_admin());
CREATE POLICY ticket_activity_visible_read ON public.ticket_activity FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.tickets t WHERE t.id = ticket_id));

-- Authenticated users can add comments only through this checked RPC; they
-- cannot insert system event kinds or choose activity IDs/timestamps.
CREATE OR REPLACE FUNCTION public.add_ticket_comment(p_ticket_id uuid, p_body text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_role text := public.current_user_role();
  v_requester uuid;
  v_category text;
  v_assignee uuid;
  v_activity public.ticket_activity;
BEGIN
  IF v_actor_id IS NULL OR v_role IS NULL THEN
    RAISE EXCEPTION 'Authenticated active user required' USING ERRCODE = '42501';
  END IF;
  IF p_body IS NULL OR char_length(trim(p_body)) NOT BETWEEN 1 AND 5000 THEN
    RAISE EXCEPTION 'Comment must be 1 to 5000 characters' USING ERRCODE = '22023';
  END IF;

  SELECT requester_id, category, assigned_to
    INTO v_requester, v_category, v_assignee
    FROM public.tickets WHERE id = p_ticket_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ticket not found' USING ERRCODE = 'P0002'; END IF;

  IF NOT (
    v_role = 'admin'
    OR (v_role = 'employee' AND v_requester = v_actor_id)
    OR (v_role = 'technician' AND v_category = 'hardware' AND v_assignee = v_actor_id)
    OR (v_role = 'it_support' AND v_category = 'software' AND v_assignee = v_actor_id)
  ) THEN
    RAISE EXCEPTION 'Comment is not permitted for this ticket' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.ticket_activity(ticket_id, actor_id, kind, body)
  VALUES (p_ticket_id, v_actor_id, 'comment', trim(p_body))
  RETURNING * INTO v_activity;
  RETURN to_jsonb(v_activity);
END; $$;
REVOKE ALL ON FUNCTION public.add_ticket_comment(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.add_ticket_comment(uuid, text) TO authenticated;

-- Status changes and an optional user remark are committed together. Ticket
-- RLS and the BEFORE/AFTER triggers remain active because this RPC is invoker.
CREATE OR REPLACE FUNCTION public.update_ticket_status(
  p_ticket_id uuid,
  p_status text,
  p_remark text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_ticket public.tickets;
BEGIN
  IF p_status NOT IN ('open','in_progress','resolved','closed') THEN
    RAISE EXCEPTION 'Invalid ticket status' USING ERRCODE = '22023';
  END IF;

  UPDATE public.tickets SET status = p_status
  WHERE id = p_ticket_id
  RETURNING * INTO v_ticket;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ticket not found or update not permitted' USING ERRCODE = '42501'; END IF;

  IF p_remark IS NOT NULL AND char_length(trim(p_remark)) > 0 THEN
    PERFORM public.add_ticket_comment(p_ticket_id, p_remark);
  END IF;
  RETURN to_jsonb(v_ticket);
END; $$;
REVOKE ALL ON FUNCTION public.update_ticket_status(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_ticket_status(uuid, text, text) TO authenticated;

-- Ticket creation activity is part of the ticket INSERT transaction.
CREATE OR REPLACE FUNCTION public.record_ticket_creation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.ticket_activity (ticket_id, actor_id, kind, body)
  VALUES (NEW.id, COALESCE(auth.uid(), NEW.requester_id), 'created', 'Complaint submitted');
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.record_ticket_creation() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_record_ticket_creation AFTER INSERT ON public.tickets
FOR EACH ROW EXECUTE FUNCTION public.record_ticket_creation();

-- Normalize the activity primary key and timestamp for every insert path.
CREATE OR REPLACE FUNCTION public.prepare_ticket_activity_insert()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.id := gen_random_uuid();
  NEW.created_at := now();
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.prepare_ticket_activity_insert() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_prepare_ticket_activity_insert BEFORE INSERT ON public.ticket_activity
FOR EACH ROW EXECUTE FUNCTION public.prepare_ticket_activity_insert();
