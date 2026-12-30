-- Apply with node scripts/quota-admin.mjs migrate on the dedicated Focal DB.
-- Each block is one statement. The migration runs as one transaction.
CREATE TABLE IF NOT EXISTS public.focal_limits (
  bucket text PRIMARY KEY,
  expires_at timestamptz NOT NULL,
  hits integer NOT NULL CHECK (hits > 0)
);
-- statement
CREATE INDEX IF NOT EXISTS focal_expiry ON public.focal_limits (expires_at);
-- statement
CREATE TABLE IF NOT EXISTS public.focal_relay_days (
  day date PRIMARY KEY,
  issued integer NOT NULL CHECK (issued >= 0)
);
-- statement
CREATE TABLE IF NOT EXISTS public.focal_relay_policy (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  enabled boolean NOT NULL DEFAULT true,
  daily_limit integer NOT NULL DEFAULT 100 CHECK (daily_limit BETWEEN 0 AND 100),
  rolling_limit integer NOT NULL DEFAULT 1200 CHECK (rolling_limit BETWEEN 0 AND 1200)
);
-- statement
INSERT INTO public.focal_relay_policy DEFAULT VALUES ON CONFLICT DO NOTHING;
-- statement
CREATE OR REPLACE FUNCTION public.focal_take_v1(
  key_name text, at_time timestamptz, until_time timestamptz, ceiling integer
) RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO public.focal_limits AS t (bucket, expires_at, hits)
    VALUES (key_name, until_time, 1)
    ON CONFLICT (bucket) DO UPDATE
      SET hits = CASE WHEN t.expires_at <= at_time THEN 1 ELSE t.hits + 1 END,
          expires_at = CASE WHEN t.expires_at <= at_time THEN until_time ELSE t.expires_at END
      WHERE t.expires_at <= at_time OR t.hits < ceiling;
  RETURN FOUND;
END
$$;
-- statement
CREATE OR REPLACE FUNCTION public.focal_admit_v1(
  action text, ip_key text, room_key text
) RETURNS integer LANGUAGE plpgsql SET search_path = pg_catalog SET timezone = 'UTC' AS $$
DECLARE
  t timestamptz := clock_timestamp();
  next_minute timestamptz := date_trunc('minute', t) + interval '1 minute';
  today date := t::date;
  policy public.focal_relay_policy%ROWTYPE;
  total integer;
  so_far integer;
BEGIN
  IF action IS NULL OR action NOT IN ('request','create','answer','camera','controller')
     OR ip_key IS NULL OR ip_key !~ '^[0-9a-f]{64}$'
     OR room_key IS NULL OR room_key !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid admission request';
  END IF;
  IF action = 'request' THEN
    -- Bounded, opportunistic deletion. Never wait for another cleanup.
    DELETE FROM public.focal_limits WHERE bucket IN (
      SELECT bucket FROM public.focal_limits WHERE expires_at <= t
      ORDER BY expires_at LIMIT 64 FOR UPDATE SKIP LOCKED
    );
    IF public.focal_take_v1('req:' || ip_key, t, next_minute, 420) THEN RETURN 200; END IF;
    RETURN 429;
  END IF;
  IF action IN ('camera', 'controller') THEN
    -- Serialize spending decisions across every Vercel instance. A missing
    -- policy row or a paused budget never permits a new relay credential.
    SELECT * INTO STRICT policy FROM public.focal_relay_policy WHERE singleton FOR UPDATE;
    IF NOT policy.enabled THEN RETURN 429; END IF;
    -- Use the database clock after any wait on the budget lock.
    t := clock_timestamp();
    next_minute := date_trunc('minute', t) + interval '1 minute';
    today := t::date;
    DELETE FROM public.focal_relay_days WHERE day < today - 31;
    SELECT coalesce(sum(issued), 0), coalesce(sum(issued) FILTER (WHERE day = today), 0)
      INTO total, so_far FROM public.focal_relay_days;
    IF total >= policy.rolling_limit OR so_far >= policy.daily_limit THEN RETURN 429; END IF;
  END IF;
  -- Exceptions roll back the entire reservation, including any tentative
  -- role claim. Once admitted, a failed provider call still costs one slot.
  BEGIN
    IF NOT public.focal_take_v1(action || ':' || room_key, t, t + interval '180 seconds', 1) THEN
      RETURN 409;
    END IF;
    IF action = 'create' AND NOT public.focal_take_v1('create-ip:' || ip_key, t, next_minute, 24) THEN
      RAISE SQLSTATE 'FL429';
    END IF;
    IF action IN ('camera', 'controller') THEN
      IF NOT public.focal_take_v1('minute:' || ip_key, t, next_minute, 12)
        OR NOT public.focal_take_v1('day:' || ip_key, t, (today+1)::timestamptz, 80) THEN
        RAISE SQLSTATE 'FL429';
      END IF;
      INSERT INTO public.focal_relay_days AS d (day, issued) VALUES (today, 1)
        ON CONFLICT (day) DO UPDATE SET issued = d.issued + 1;
    END IF;
  EXCEPTION WHEN SQLSTATE 'FL429' THEN
    RETURN 429;
  END;
  RETURN 200;
END
$$;
-- statement
-- A probe can warn before exhaustion without disclosing traffic counts.
CREATE OR REPLACE FUNCTION public.focal_reserve_v1(
  action text, ip_key text, room_key text
) RETURNS TABLE(status integer, low boolean) LANGUAGE plpgsql
SET search_path = pg_catalog SET timezone = 'UTC' AS $$
DECLARE
  today date;
BEGIN
  status := public.focal_admit_v1(action, ip_key, room_key);
  today := clock_timestamp()::date;
  SELECT NOT enabled OR
         coalesce(sum(issued) FILTER (WHERE day = today),0) * 5 >= daily_limit * 4 OR
         coalesce(sum(issued),0) * 5 >= rolling_limit * 4
    INTO STRICT low
    FROM public.focal_relay_policy LEFT JOIN public.focal_relay_days ON day >= today - 31
    WHERE singleton GROUP BY singleton;
  RETURN NEXT;
END
$$;
