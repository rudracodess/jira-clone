import { useState, type FormEvent } from 'react';
import { LogIn, ShieldCheck, User } from 'lucide-react';
import toast from 'react-hot-toast';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { PasswordInput } from '@/components/ui/passwordInput';
import { useAuth } from '@/context/authContext';
export function LoginPage() {
  const { login, authError } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const trimmedUsername = username.trim().toLowerCase();
    if (!trimmedUsername || trimmedUsername.length < 3) {
      setFormError('Please enter your assigned username.');
      return;
    }
    if (!password) {
      setFormError('Please enter your password.');
      return;
    }

    setSubmitting(true);
    try {
      const signedInUser = await login(trimmedUsername, password);
      toast.success(`Welcome back, ${signedInUser.full_name}`);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to sign in. Please try again.';
      setFormError(message);
    } finally {
      setSubmitting(false);
    }
  };

  const displayError = formError ?? authError;

  return (
    <div className="flex min-h-screen flex-col justify-between bg-slate-100 px-4 py-8 sm:px-6">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-blue-600 text-lg font-bold text-white shadow-sm">
            IT
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            ServiceDesk IT
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Internal IT Helpdesk &amp; Issue Tracking Portal
          </p>
        </div>

        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-blue-600" />
              <h2 className="text-sm font-semibold text-slate-900">
                Sign in to your account
              </h2>
            </div>
          </CardHeader>

          <CardBody>
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4" noValidate>
              {displayError && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
                >
                  {displayError}
                </div>
              )}

              <div>
                <label
                  htmlFor="login-username"
                  className="block text-xs font-semibold uppercase tracking-wide text-slate-700"
                >
                  Username
                </label>
                <div className="relative mt-1.5">
                  <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="login-username"
                    type="text"
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="e.g. john.doe"
                    disabled={submitting}
                    className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 disabled:bg-slate-50"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="login-password"
                  className="block text-xs font-semibold uppercase tracking-wide text-slate-700"
                >
                  Password
                </label>
                <div className="mt-1.5">
                  <PasswordInput
                    id="login-password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    disabled={submitting}
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-600/40 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <LogIn className="h-4 w-4" />
                <span>{submitting ? 'Signing in...' : 'Sign In'}</span>
              </button>
            </form>

            <div className="mt-5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
              <p className="font-semibold text-slate-800">Admin-Provisioned Access</p>
              <p className="mt-0.5 leading-relaxed">
                Public registration is disabled. Sign in with the username and temporary
                password assigned by your IT Administrator.
              </p>
            </div>
          </CardBody>
        </Card>

      </div>

      <footer className="mt-8 text-center text-xs text-slate-500">
        ServiceDesk IT • Authenticated via Supabase Auth JWT &amp; Hono RBAC
      </footer>
    </div>
  );
}
