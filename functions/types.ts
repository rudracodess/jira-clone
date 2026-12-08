export type UserRole =
  | 'admin'
  | 'manager'
  | 'technician'
  | 'it_support'
  | 'employee';

export interface Env {
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

export interface UserProfile {
  id: string;
  username: string;
  full_name: string;
  email: string;
  role: UserRole;
  is_active: boolean;
  password_changed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AppVariables {
  user: UserProfile;
  accessToken: string;
}

export interface AppContext {
  Bindings: Env;
  Variables: AppVariables;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
  };
}
