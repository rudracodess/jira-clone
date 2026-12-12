CREATE OR REPLACE FUNCTION public.enforce_ticket_update_rules()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_role text := public.current_user_role();
BEGIN
  IF auth.role() = 'service_role' OR v_role = 'admin' THEN RETURN NEW; END IF;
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

CREATE OR REPLACE FUNCTION public.record_ticket_update_activity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_role text := public.current_user_role();
  v_actor_id uuid := auth.uid();
  v_actor_name text;
BEGIN
  IF auth.role() = 'service_role' THEN RETURN NEW; END IF;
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
    ELSIF OLD.assigned_to IS NULL AND NEW.assigned_to = v_actor_id THEN
      INSERT INTO public.ticket_activity(ticket_id, actor_id, kind, body)
      VALUES (NEW.id, v_actor_id, 'assignment',
        COALESCE(v_actor_name, 'Support staff') || ' claimed this complaint');
    END IF;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.ticket_activity(ticket_id, actor_id, kind, body)
    VALUES (NEW.id, v_actor_id, 'status',
      'Status changed from ' || OLD.status || ' to ' || NEW.status);
  END IF;

  IF NEW.priority IS DISTINCT FROM OLD.priority THEN
    INSERT INTO public.ticket_activity(ticket_id, actor_id, kind, body)
    VALUES (NEW.id, v_actor_id, 'priority',
      'Priority changed from ' || OLD.priority || ' to ' || NEW.priority);
  END IF;

  RETURN NEW;
END; $$;