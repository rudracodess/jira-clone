-- Meeting 4: AI Issue Triage & Solution fields on public.tickets
ALTER TABLE public.tickets
  ADD COLUMN IF NOT EXISTS ai_issue_type TEXT CHECK (ai_issue_type IN ('software', 'hardware')),
  ADD COLUMN IF NOT EXISTS ai_problem_summary TEXT,
  ADD COLUMN IF NOT EXISTS ai_suggested_solution JSONB,
  ADD COLUMN IF NOT EXISTS ai_status TEXT NOT NULL DEFAULT 'pending' CHECK (ai_status IN ('pending', 'completed', 'failed')),
  ADD COLUMN IF NOT EXISTS ai_overridden_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS ai_analyzed_at TIMESTAMPTZ;
