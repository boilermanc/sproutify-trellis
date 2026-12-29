-- Internal Sweetwater pilot. Apply only through the Trellis migration owner.
-- No browser grants, customer identities, transcripts or contact details.
CREATE TABLE IF NOT EXISTS public.sw_flow_prices (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  provider text NOT NULL,
  model text NOT NULL,
  effective_from timestamptz NOT NULL,
  input_per_million numeric NOT NULL CHECK (input_per_million >= 0),
  output_per_million numeric NOT NULL CHECK (output_per_million >= 0),
  cached_per_million numeric NOT NULL CHECK (cached_per_million >= 0),
  source_url text NOT NULL,
  UNIQUE (provider, model, effective_from)
);

CREATE TABLE IF NOT EXISTS public.sw_flow_events (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  occurred_at timestamptz NOT NULL,
  client text NOT NULL CHECK (client = 'sweetwater'),
  workflow text NOT NULL CHECK (workflow = 'sage-card-chat'),
  kind text NOT NULL CHECK (kind IN ('usage', 'run', 'lead')),
  event_key text NOT NULL CHECK (length(event_key) BETWEEN 1 AND 300),
  run_id text NOT NULL CHECK (length(run_id) BETWEEN 1 AND 120),
  is_test boolean NOT NULL,
  status text NOT NULL CHECK (status IN ('succeeded','failed','unknown')),
  provider text,
  model text,
  input_tokens bigint CHECK (input_tokens >= 0),
  output_tokens bigint CHECK (output_tokens >= 0),
  cached_tokens bigint CHECK (cached_tokens >= 0),
  request_id uuid REFERENCES public.sweetwater_inquiries(request_id),
  price_id uuid REFERENCES public.sw_flow_prices(id),
  cost_usd numeric(18,9),
  UNIQUE (client, workflow, kind, event_key),
  CHECK (cached_tokens IS NULL OR input_tokens IS NULL OR cached_tokens <= input_tokens),
  CHECK ((kind = 'lead') = (request_id IS NOT NULL)),
  CHECK (kind <> 'lead' OR status = 'succeeded'),
  CHECK (kind = 'usage' OR (provider IS NULL AND model IS NULL AND input_tokens IS NULL
    AND output_tokens IS NULL AND cached_tokens IS NULL AND price_id IS NULL AND cost_usd IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS sw_flow_one_lead_idx ON public.sw_flow_events(request_id) WHERE kind = 'lead';
CREATE UNIQUE INDEX IF NOT EXISTS sw_flow_one_run_idx ON public.sw_flow_events(client,workflow,run_id) WHERE kind = 'run';
CREATE INDEX IF NOT EXISTS sw_flow_reporting_idx ON public.sw_flow_events(client,workflow,occurred_at);

CREATE OR REPLACE FUNCTION public.sw_flow_prepare_event()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  price public.sw_flow_prices;
  inquiry public.sweetwater_inquiries;
BEGIN
  NEW.cost_usd := NULL;
  NEW.price_id := NULL;
  IF NEW.kind = 'usage' AND NEW.input_tokens IS NOT NULL AND NEW.output_tokens IS NOT NULL
     AND NEW.cached_tokens IS NOT NULL THEN
    SELECT * INTO price FROM public.sw_flow_prices
      WHERE provider = NEW.provider AND model = NEW.model AND effective_from <= NEW.occurred_at
      ORDER BY effective_from DESC LIMIT 1;
    IF FOUND THEN
      NEW.price_id := price.id;
      NEW.cost_usd := ((NEW.input_tokens - NEW.cached_tokens) * price.input_per_million
        + NEW.cached_tokens * price.cached_per_million
        + NEW.output_tokens * price.output_per_million) / 1000000;
    END IF;
  ELSIF NEW.kind = 'lead' THEN
    SELECT * INTO inquiry FROM public.sweetwater_inquiries WHERE request_id = NEW.request_id;
    IF NOT FOUND OR inquiry.intent <> 'legacy-card' THEN
      RAISE EXCEPTION 'Flow Meter requires a persisted Sage inquiry';
    END IF;
    -- A logging retry cannot move a lead to a different month or count test data as real.
    NEW.occurred_at := inquiry.created_at;
    NEW.is_test := inquiry.is_test;
    NEW.event_key := inquiry.request_id::text;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.sw_flow_prepare_event() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sw_flow_prepare_event() TO service_role;
DROP TRIGGER IF EXISTS sw_flow_prepare ON public.sw_flow_events;
CREATE TRIGGER sw_flow_prepare BEFORE INSERT ON public.sw_flow_events
  FOR EACH ROW EXECUTE FUNCTION public.sw_flow_prepare_event();

ALTER TABLE public.sw_flow_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sw_flow_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sw_flow_prices, public.sw_flow_events FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.sw_flow_prices, public.sw_flow_events TO service_role;
DROP POLICY IF EXISTS sw_flow_prices_service ON public.sw_flow_prices;
CREATE POLICY sw_flow_prices_service ON public.sw_flow_prices TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS sw_flow_events_service ON public.sw_flow_events;
CREATE POLICY sw_flow_events_service ON public.sw_flow_events TO service_role USING (true) WITH CHECK (true);

CREATE OR REPLACE VIEW public.sw_flow_monthly WITH (security_invoker = true) AS
WITH totals AS (
  SELECT client, workflow, date_trunc('month',occurred_at AT TIME ZONE 'America/New_York')::date AS month,
    count(*) FILTER (WHERE kind = 'usage') AS logged_calls,
    count(*) FILTER (WHERE kind = 'usage' AND cost_usd IS NULL) AS unpriced_calls,
    sum(cost_usd) FILTER (WHERE kind = 'usage') AS known_cost_usd,
    count(*) FILTER (WHERE kind = 'run') AS recorded_runs,
    count(*) FILTER (WHERE kind = 'run' AND status = 'failed') AS failed_runs,
    count(*) FILTER (WHERE kind = 'lead') AS saved_leads
  FROM public.sw_flow_events WHERE NOT is_test GROUP BY 1,2,3
)
SELECT *,
  CASE WHEN unpriced_calls = 0 AND logged_calls > 0 THEN known_cost_usd END AS estimated_cost_usd,
  CASE WHEN unpriced_calls = 0 AND logged_calls > 0 THEN known_cost_usd / nullif(saved_leads,0) END AS cost_per_saved_lead_usd
FROM totals;

CREATE OR REPLACE VIEW public.sw_flow_daily WITH (security_invoker = true) AS
SELECT client,workflow,(occurred_at AT TIME ZONE 'America/New_York')::date AS day,
  count(*) FILTER (WHERE kind = 'usage') AS logged_calls,
  count(*) FILTER (WHERE kind = 'usage' AND cost_usd IS NULL) AS unpriced_calls,
  sum(cost_usd) FILTER (WHERE kind = 'usage') AS known_cost_usd,
  count(*) FILTER (WHERE kind = 'run' AND status = 'failed') AS failed_runs,
  count(*) FILTER (WHERE kind = 'lead') AS saved_leads
FROM public.sw_flow_events WHERE NOT is_test GROUP BY 1,2,3;
REVOKE ALL ON public.sw_flow_monthly, public.sw_flow_daily FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.sw_flow_monthly, public.sw_flow_daily TO service_role;

-- Deliberately no price seed: verify billing tier and exact model before activation.
-- Output tokens must include billable thinking tokens; input includes cache reads.
-- Unknown usage/pricing stays NULL. Counts are observed events, not proof of full coverage.
