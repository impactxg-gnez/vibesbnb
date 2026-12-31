-- Optional event log for referral link shares and /r/[code] clicks.
-- Safe and idempotent to run in Supabase SQL Editor.

CREATE TABLE IF NOT EXISTS public.referral_link_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  referral_id UUID REFERENCES public.referrals (id) ON DELETE CASCADE,
  referrer_user_id UUID NOT NULL,
  code TEXT NOT NULL,
  event_type TEXT NOT NULL, -- 'shared' | 'clicked'
  channel TEXT,             -- 'copy_link' | 'copy_code' | 'whatsapp' | 'email' | 'twitter' | 'native_share' | 'visit'
  link_type TEXT,           -- 'host' | 'guest' | 'code'
  shared_url TEXT,
  ip_hash TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS referral_link_events_code_idx
  ON public.referral_link_events (code, created_at DESC);

CREATE INDEX IF NOT EXISTS referral_link_events_referrer_idx
  ON public.referral_link_events (referrer_user_id, created_at DESC);

ALTER TABLE public.referral_link_events ENABLE ROW LEVEL SECURITY;

SELECT 'referral_link_events table ready' AS status;
