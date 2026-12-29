-- Remove the business-type requirement; keep all other completion checks.
DO $migration$
DECLARE original text; revised text;
BEGIN
 SELECT pg_get_functiondef('public.onestep_save_day(integer,integer,jsonb,boolean)'::regprocedure) INTO original;
 revised:=replace(original,$old$coalesce(f->>'businessType','') not in ('Dental or medical office','Law or accounting firm','Contractor or trade','Retail shop','Restaurant','Other') or $old$,'');
 revised:=replace(revised,'Choose a business, step and smallest fix','Choose a step and one small change');
 revised:=replace(revised,'Invalid business steps','Invalid personal steps');
 revised:=replace(revised,'Invalid business step','Invalid personal step');
 revised:=replace(revised,'Invalid business minutes','Invalid doing or waiting minutes');
 -- New saves omit the obsolete field. Historical JSON is preserved until saved.
 revised:=replace(revised,'result.friday:=f;',$new$result.friday:=f - 'businessType';$new$);
 IF revised=original AND position('Choose a step and one small change' in original)=0 THEN RAISE EXCEPTION 'Unexpected Friday validation; inspect before applying'; END IF;
 EXECUTE revised;
END;
$migration$;
