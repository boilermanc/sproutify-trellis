-- Negative-only marker: never grants privileges. Existing identities unchanged.
-- Preserve the current function body, adding only an early return for OneStep.
DO $migration$
DECLARE body text; modified text;
BEGIN
  SELECT pg_get_functiondef('public.handle_new_user()'::regprocedure) INTO body;
  IF position('onestep_signup_isolation' in body)>0 THEN RETURN; END IF;
  IF position('INSERT INTO public.profiles' in body)=0 OR position('UPDATE public.trellis_users' in body)=0 THEN
    RAISE EXCEPTION 'Unexpected signup function; inspect before applying';
  END IF;
  modified := regexp_replace(body, E'BEGIN\\s*', E'BEGIN\n  -- onestep_signup_isolation: skip Trellis enrollment and global subscription.\n  IF NEW.raw_user_meta_data->>''signup_source'' = ''onestep'' THEN\n    RETURN NEW;\n  END IF;\n');
  IF modified=body THEN RAISE EXCEPTION 'Signup guard could not be inserted'; END IF;
  EXECUTE modified;
END;
$migration$;
