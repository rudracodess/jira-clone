-- Store visible password on profiles for admin user management display
ALTER TABLE public.profiles
ADD COLUMN IF NOT EXISTS visible_password text;
