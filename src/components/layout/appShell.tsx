import { useEffect, useState, type ReactNode } from 'react';
import {
  BarChart3,
  FolderKanban,
  Inbox,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Network,
  PlusCircle,
  Settings,
  ShieldCheck,
  Sun,
  Ticket,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { ROLE_LABELS, ROLE_NAVIGATION } from '@/config/navigation';
import { cn } from '@/lib/utils';
import type { NavItem, UserProfile } from '@/types';
import { Badge } from '@/components/ui/badge';

const ICON_MAP: Record<NavItem['iconName'], typeof LayoutDashboard> = {
  'layout-dashboard': LayoutDashboard,
  ticket: Ticket,
  users: Users,
  network: Network,
  'bar-chart': BarChart3,
  settings: Settings,
  inbox: Inbox,
  wrench: Wrench,
  monitor: Monitor,
  'plus-circle': PlusCircle,
  'folder-kanban': FolderKanban,
  'key-round': KeyRound,
};

interface AppShellProps {
  user: UserProfile;
  onLogout?: () => void;
  activeNavId: string;
  onSelectNav: (id: string) => void;
  children: ReactNode;
}

export function AppShell({
  user,
  onLogout,
  activeNavId,
  onSelectNav,
  children,
}: AppShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isDark, setIsDark] = useState(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('servicedesk-theme') === 'dark';
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    localStorage.setItem('servicedesk-theme', isDark ? 'dark' : 'light');
  }, [isDark]);
  const navItems = ROLE_NAVIGATION[user.role];
  const activeItem =
    activeNavId === 'change-password'
      ? {
          id: 'change-password',
          label: 'Change Password',
          iconName: 'key-round' as const,
          description: 'Update your account password securely.',
        }
      : navItems.find((item) => item.id === activeNavId) ?? navItems[0];

  const sidebarContent = (
    <div className="flex h-full flex-col bg-slate-900 text-slate-100">
      {/* Brand header */}
      <div className="flex h-16 items-center justify-between border-b border-slate-800 px-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 font-bold text-white shadow-sm">
            IT
          </div>
          <div>
            <p className="text-sm font-semibold leading-tight text-white">
              ServiceDesk IT
            </p>
            <p className="text-[11px] text-slate-400">IT Service Management</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-white lg:hidden"
          aria-label="Close navigation menu"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Role context pill */}
      <div className="border-b border-slate-800 px-4 py-3">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Authenticated Role
          </span>
          <Badge tone="emerald" className="border-emerald-500/30 bg-emerald-500/15 text-emerald-300">Verified</Badge>
        </div>
        <p className="mt-1 text-sm font-medium text-white">
          {ROLE_LABELS[user.role]} Portal
        </p>
        {user && (
          <p className="mt-0.5 truncate text-xs text-slate-400">@{user.username}</p>
        )}
      </div>

      {/* Navigation */}
      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="Sidebar">
        {navItems.map((item) => {
          const Icon = ICON_MAP[item.iconName];
          const isActive = item.id === activeItem.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectNav(item.id);
                setMobileOpen(false);
              }}
              className={cn(
                'flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors',
                isActive
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              )}
            >
              <span className="flex items-center gap-2.5">
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </span>
            </button>
          );
        })}

        {(
          <div className="pt-3">
            <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Account
            </p>
            <button
              type="button"
              onClick={() => {
                onSelectNav('change-password');
                setMobileOpen(false);
              }}
              className={cn(
                'flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors',
                activeItem.id === 'change-password'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              )}
            >
              <KeyRound className="h-4 w-4 shrink-0" />
              <span>Change Password</span>
            </button>
          </div>
        )}
      </nav>

      {/* Authenticated user controls */}
      {user && (
        <div className="border-t border-slate-800 bg-slate-950/60 p-4">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-200">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            <span className="truncate">{user.full_name}</span>
          </div>
          <button
            type="button"
            onClick={() => setIsDark((prev) => !prev)}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-700 hover:text-white"
          >
            {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            <span>{isDark ? 'Light Mode' : 'Dark Mode'}</span>
          </button>
          {onLogout && (
            <button
              type="button"
              onClick={onLogout}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-700 hover:text-white"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className="flex min-h-screen bg-slate-50">
      <aside className="hidden w-64 shrink-0 lg:sticky lg:top-0 lg:block lg:h-screen">{sidebarContent}</aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-50 w-64 shrink-0">{sidebarContent}</aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-slate-200 bg-white px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-semibold text-slate-900 sm:text-lg">
                  {activeItem.label}
                </h1>
                <Badge tone="emerald">{ROLE_LABELS[user.role]}</Badge>
              </div>
              <p className="hidden text-xs text-slate-500 sm:block">
                {`Signed in as ${user.full_name} (${ROLE_LABELS[user.role]})`}
              </p>
            </div>
          </div>

        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8">{children}</main>
      </div>
    </div>
  );
}
