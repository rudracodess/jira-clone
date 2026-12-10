export type UserRole =
  | 'admin'
  | 'manager'
  | 'technician'
  | 'it_support'
  | 'employee';

export type TicketCategory = 'hardware' | 'software' | 'needs_review';

export type TicketPriority = 'low' | 'medium' | 'high' | 'critical';

export type TicketStatus = 'open' | 'in_progress' | 'resolved' | 'closed';

export interface UserProfile {
  id: string;
  username: string;
  full_name: string;
  email: string;
  role: UserRole;
  is_active: boolean;
  password_changed_at: string | null;
  visible_password?: string | null;
  created_at: string;
  updated_at: string;
}

export interface OrganizationMember {
  id: string;
  username: string;
  full_name: string;
  email: string;
  role: UserRole;
  is_active: boolean;
  created_at: string;
}

export interface ManagerStaffAssignment {
  id: string;
  manager_id: string;
  member_id: string;
  assigned_by: string | null;
  created_at: string;
}

export interface ManagerTeamSummary {
  manager: OrganizationMember;
  assignments: Array<ManagerStaffAssignment & { member: OrganizationMember }>;
  staffCounts: {
    employee: number;
    technician: number;
    it_support: number;
    total: number;
  };
}

export interface OrganizationSummary {
  totals: {
    users: number;
    activeUsers: number;
    inactiveUsers: number;
    managers: number;
  };
  countsByRole: Record<UserRole, { total: number; active: number; inactive: number }>;
  unassignedByRole: Record<'employee' | 'technician' | 'it_support', number>;
  teams: ManagerTeamSummary[];
  assignmentSummaries: Array<
    ManagerStaffAssignment & { manager: OrganizationMember; member: OrganizationMember }
  >;
  unassignedStaff: OrganizationMember[];
  assignableStaff: OrganizationMember[];
}

export interface AuthSession {
  access_token: string;
  refresh_token: string;
  expires_at: number | null;
}

export interface NavItem {
  id: string;
  label: string;
  iconName:
    | 'layout-dashboard'
    | 'ticket'
    | 'users'
    | 'network'
    | 'bar-chart'
    | 'settings'
    | 'inbox'
    | 'wrench'
    | 'monitor'
    | 'plus-circle'
    | 'folder-kanban'
    | 'key-round';
  description: string;
}

export interface HealthResponse {
  status: string;
  service: string;
  runtime: string;
  timestamp: string;
  envConfigured: {
    supabaseUrl: boolean;
    supabaseAnonKey: boolean;
    supabaseServiceRoleKey: boolean;
  };
}
