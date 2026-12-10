# Database Structure — IT Helpdesk & Issue Tracking System

## Overview

The application uses **Supabase PostgreSQL** with **Supabase Auth** (`auth.users`) for credential hashing and JWT issuance, paired with custom relational tables in the `public` schema governed by **Row Level Security (RLS)** and least-privilege PostgreSQL grants.

---

## Main Table: `public.profiles`

`public.profiles` is the central application user table. It links 1:1 with `auth.users(id)` (`ON DELETE CASCADE`) and serves as the single source of truth for application identity, role authorization, and account status.

| Column | Type | Constraints / Notes |
| --- | --- | --- |
| `id` | `uuid` | `PRIMARY KEY`, FK → `auth.users(id)` (`ON DELETE CASCADE`) |
| `username` | `text` | `NOT NULL`, case-insensitive unique index `idx_profiles_username_lower`, format `^[a-zA-Z0-9][a-zA-Z0-9._-]{2,31}$` |
| `full_name` | `text` | `NOT NULL`, `char_length(trim(full_name)) >= 2` |
| `email` | `text` | `NOT NULL`, case-insensitive unique index `idx_profiles_email_lower` |
| `role` | `text` | `NOT NULL`, FK → `public.roles(name)` |
| `is_active` | `boolean` | `NOT NULL DEFAULT true`; disabled users are blocked from API login and access |
| `password_changed_at` | `timestamptz` | `NULL` initially and upon admin password reset; set when user updates password |
| `created_at` | `timestamptz` | `NOT NULL DEFAULT now()` |
| `updated_at` | `timestamptz` | `NOT NULL DEFAULT now()`, auto-maintained by `trg_profiles_updated_at` |

### Why `public.profiles` Is Separate From `auth.users`
- `auth.users` is internal to Supabase Auth and stores password hashes and session metadata.
- `public.profiles` stores application-specific attributes (`username`, `role`, `is_active`, `password_changed_at`), enables foreign-key relationships to team assignments and future ticket tables, and lets PostgreSQL RLS policies enforce per-role row visibility without trusting mutable JWT `user_metadata`.

---

## Supporting Tables & Relationships

### 1. `public.roles` (Reference Lookup Table)
- **Purpose:** Enforces the five predefined application roles (`admin`, `manager`, `technician`, `it_support`, `employee`).
- **Columns:** `name` (`PRIMARY KEY`), `display_name`, `description`, `created_at`.
- **Security:** `SELECT` only for `authenticated` users; no write grants or write policies.

### 2. `public.manager_staff_assignments` (Team Supervision Mapping)
- **Purpose:** Optional mapping assigning Employees, Technicians, and IT Support staff to a supervising Manager, subject to role-specific assignment limits.
- **Columns:** `id` (`PRIMARY KEY`), `manager_id` (FK → `profiles.id`), `member_id` (FK → `profiles.id`), `assigned_by` (FK → `profiles.id`), `created_at`, `updated_at`.
- **Constraints & Triggers:**
  - `UNIQUE (manager_id, member_id)` prevents duplicate assignments.
  - `CHECK (manager_id <> member_id)` prevents self-assignment.
  - `trg_validate_manager_staff_roles` guarantees `manager_id` is an active Manager and the member is an active Employee, Technician, or IT Support user. Employees may have one Manager; support staff may have multiple.
  - `trg_cleanup_invalid_manager_staff_assignments` automatically deletes stale assignments when a profile role changes outside the supported assignment roles.

### 3. Ticket lifecycle and activity
- `public.tickets` stores requester, category, priority, status, and support assignee. Ticket IDs and creation/update timestamps are generated or normalized by database triggers; category/role and status constraints are enforced in PostgreSQL.
- `public.ticket_activity` stores comments and ticket events. Authenticated users can read rows for tickets visible to them but cannot insert activity rows directly. Comments use the checked `add_ticket_comment` RPC; creation and state-change events are written by database triggers in the same transaction as the ticket mutation.
- `update_ticket_status` is an invoker RPC: it retains ticket RLS and update triggers while committing a status change and optional remark together. Managers have read-only activity access for tickets handled by their active assigned support staff.

### Entity Relationship Diagram

```text
auth.users (Supabase Auth: id, email, encrypted_password)
    │ 1:1 (ON DELETE CASCADE)
    ▼
public.profiles (MAIN TABLE: id, username, full_name, email, role, is_active)
    ├──▶ public.roles (role → roles.name)
    ├──▶ public.manager_staff_assignments (manager_id, member_id, assigned_by → profiles.id)
    ├──▶ tickets (requester, category, priority, status, support assignee)
    └──▶ ticket_activity (database-controlled comments, status, assignment, and priority history)
```

---

## Migration Files

1. Migration `0001` — Creates `roles`, `profiles`, `manager_staff_assignments`, indexes, and integrity triggers.
2. Migration `0002` — Configures `SECURITY DEFINER` helpers, profile guards, explicit grants, and RLS policies.
3. Migration `0003` — Adds and backfills `username`, uniqueness/format constraints, and username protection.
4. Migration `0004` — Enforces role-specific Manager assignment limits and immutable assignment audit fields.
5. Migration `0005` — Adds ticket and activity tables, lifecycle constraints, atomic activity triggers, and role-scoped RLS.

Apply migrations in numeric order to each Supabase environment that has not already received them. Review the migration state before applying; do not rerun SQL already recorded as applied.
