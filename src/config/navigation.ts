import type { NavItem, UserRole } from '@/types';

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Admin',
  manager: 'Manager',
  technician: 'Technician',
  it_support: 'IT Support',
  employee: 'Employee',
};

export const ROLE_DESCRIPTIONS: Record<UserRole, string> = {
  admin: 'Full system access, user provisioning, team assignment, and ticket creation',
  manager: 'Read-only monitoring of assigned technicians and IT support staff',
  technician: 'Hardware complaint queue, claiming, resolution, and history',
  it_support: 'Software complaint queue, claiming, resolution, and history',
  employee: 'Submit complaints, track status, comment, and reopen tickets',
};

export const ROLE_NAVIGATION: Record<UserRole, NavItem[]> = {
  admin: [
    {
      id: 'dashboard',
      label: 'Dashboard',
      iconName: 'layout-dashboard',
      description: 'Organization-wide user statistics and team staffing overview.',
    },
    {
      id: 'complaints',
      label: 'Complaints',
      iconName: 'ticket',
      description: 'All hardware, software, and review-flagged tickets across the organization.',
    },
    {
      id: 'raise-ticket',
      label: 'Create Ticket',
      iconName: 'plus-circle',
      description: 'Submit a new hardware or software ticket for yourself.',
    },
    {
      id: 'users',
      label: 'User Management',
      iconName: 'users',
      description: 'Create users, edit details, toggle account status, and reset passwords.',
    },
    {
      id: 'teams',
      label: 'Team Management',
      iconName: 'network',
      description: 'Assign Employees, Technicians, and IT Support staff to Managers.',
    },
    {
      id: 'reports',
      label: 'Reports',
      iconName: 'bar-chart',
      description: 'User statistics, team staffing summaries, and Excel export.',
    },
    {
      id: 'settings',
      label: 'Settings',
      iconName: 'settings',
      description: 'Password management and system integration status.',
    },
  ],
  manager: [
    {
      id: 'dashboard',
      label: 'Dashboard',
      iconName: 'layout-dashboard',
      description: 'Read-only overview of your assigned support staff.',
    },
    {
      id: 'team-members',
      label: 'Team Members',
      iconName: 'users',
      description: 'Technicians and IT Support members assigned to your supervision.',
    },
    {
      id: 'complaints',
      label: 'Complaints',
      iconName: 'ticket',
      description: 'Tickets handled by your assigned support staff.',
    },
    {
      id: 'performance',
      label: 'Performance',
      iconName: 'bar-chart',
      description: 'Individual resolution throughput for assigned team members.',
    },
  ],
  technician: [
    {
      id: 'dashboard',
      label: 'Dashboard',
      iconName: 'layout-dashboard',
      description: 'Hardware queue summary, active assignments, and recent updates.',
    },
    {
      id: 'hardware-queue',
      label: 'Hardware Queue',
      iconName: 'wrench',
      description: 'Unclaimed hardware complaints ready to claim.',
    },
    {
      id: 'my-tickets',
      label: 'My Tickets',
      iconName: 'folder-kanban',
      description: 'Hardware complaints currently assigned to or resolved by you.',
    },
  ],
  it_support: [
    {
      id: 'dashboard',
      label: 'Dashboard',
      iconName: 'layout-dashboard',
      description: 'Software queue summary, active assignments, and recent updates.',
    },
    {
      id: 'software-queue',
      label: 'Software Queue',
      iconName: 'monitor',
      description: 'Unclaimed software complaints ready to claim.',
    },
    {
      id: 'my-tickets',
      label: 'My Tickets',
      iconName: 'folder-kanban',
      description: 'Software complaints currently assigned to or resolved by you.',
    },
  ],
  employee: [
    {
      id: 'dashboard',
      label: 'Dashboard',
      iconName: 'layout-dashboard',
      description: 'Overview of your submitted complaints and recent status changes.',
    },
    {
      id: 'raise-complaint',
      label: 'Raise Complaint',
      iconName: 'plus-circle',
      description: 'Submit a new hardware or software issue with automatic classification.',
    },
    {
      id: 'my-complaints',
      label: 'My Complaints',
      iconName: 'inbox',
      description: 'Track progress, comment, review resolutions, or reopen tickets.',
    },
  ],
};
