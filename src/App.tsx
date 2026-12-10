import { lazy, Suspense, useEffect, useState } from 'react';
import { Toaster } from 'react-hot-toast';
import { AppShell } from '@/components/layout/AppShell';
import { ROLE_NAVIGATION } from '@/config/navigation';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { LoginPage } from '@/pages/LoginPage';

const ChangePasswordPage = lazy(() => import('@/pages/ChangePasswordPage').then((m) => ({ default: m.ChangePasswordPage })));
const AdminUsersPage = lazy(() => import('@/pages/AdminUsersPage').then((m) => ({ default: m.AdminUsersPage })));
const AdminDashboardPage = lazy(() => import('@/pages/AdminDashboardPage').then((m) => ({ default: m.AdminDashboardPage })));
const AdminTeamsPage = lazy(() => import('@/pages/AdminTeamsPage').then((m) => ({ default: m.AdminTeamsPage })));
const AdminReportsPage = lazy(() => import('@/pages/AdminReportsPage').then((m) => ({ default: m.AdminReportsPage })));
const ManagerWorkspacePage = lazy(() => import('@/pages/ManagerWorkspacePage').then((m) => ({ default: m.ManagerWorkspacePage })));
const TicketWorkspacePage = lazy(() => import('@/pages/TicketWorkspacePage').then((m) => ({ default: m.TicketWorkspacePage })));

function AppContent() {
  const { user, accessToken, loading: authLoading, logout } = useAuth();
  const [activeNavId, setActiveNavId] = useState<string>('dashboard');

  useEffect(() => {
    if (user) {
      setActiveNavId(ROLE_NAVIGATION[user.role][0].id);
    }
  }, [user]);

  const handleLogout = async () => {
    await logout();
    setActiveNavId('dashboard');
  };

  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="text-center">
          <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-blue-600 border-t-transparent" />
          <p className="mt-3 text-sm font-medium text-slate-600">
            Restoring secure session...
          </p>
        </div>
      </div>
    );
  }

  // Protected route gate: unauthenticated users see LoginPage.
  if (!user || !accessToken) {
    return <LoginPage />;
  }

  const mustChangePassword = user.password_changed_at === null;

  // Authenticated role-scoped shell
  return (
    <AppShell
      user={user}
      onLogout={() => void handleLogout()}
      activeNavId={mustChangePassword ? 'change-password' : activeNavId}
      onSelectNav={(id) => {
        if (!mustChangePassword || id === 'change-password') setActiveNavId(id);
      }}
    >
      <Suspense fallback={<PageLoading />}>
      {mustChangePassword || activeNavId === 'change-password' ? (
        <ChangePasswordPage />
      ) : ['complaints','my-tickets','hardware-queue','software-queue','raise-complaint','raise-ticket','my-complaints'].includes(activeNavId) ? (
        <TicketWorkspacePage user={user} token={accessToken} view={activeNavId === 'raise-ticket' ? 'raise-complaint' : activeNavId === 'hardware-queue' || activeNavId === 'software-queue' ? 'queue' : activeNavId === 'my-tickets' ? 'my-tickets' : activeNavId} />
      ) : user.role === 'admin' && activeNavId === 'dashboard' ? (
        <AdminDashboardPage accessToken={accessToken} />
      ) : user.role === 'admin' && activeNavId === 'users' ? (
        <AdminUsersPage accessToken={accessToken} currentUserId={user.id} />
      ) : user.role === 'admin' && activeNavId === 'teams' ? (
        <AdminTeamsPage accessToken={accessToken} />
      ) : user.role === 'admin' && activeNavId === 'reports' ? (
        <AdminReportsPage accessToken={accessToken} />
      ) : user.role === 'manager' ? (
        <ManagerWorkspacePage accessToken={accessToken} activeNavId={activeNavId} />
      ) : (user.role === 'technician' || user.role === 'it_support' || user.role === 'employee') && activeNavId === 'dashboard' ? (
        <TicketWorkspacePage user={user} token={accessToken} view={user.role === 'employee' ? 'my-complaints' : 'my-tickets'} />
      ) : user.role === 'admin' && activeNavId === 'settings' ? (
        <ChangePasswordPage />
      ) : (
        <TicketWorkspacePage user={user} token={accessToken} view="my-complaints" />
      )}
      </Suspense>
    </AppShell>
  );
}

function PageLoading() {
  return <div className="mx-auto max-w-6xl animate-pulse text-sm font-medium text-slate-500">Loading page…</div>;
}

export function App() {
  return (
    <AuthProvider>
      <Toaster position="top-right" />
      <AppContent />
    </AuthProvider>
  );
}

export default App;
