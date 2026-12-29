-- Auth inserts users before applying the requested Postgres role.
-- signup_source only suppresses automatic enrollment; it never grants permissions.
CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $function$
BEGIN
 IF NEW.role='sw_portal_client' OR NEW.raw_user_meta_data->>'signup_source' IN ('onestep','sweetwater_client') THEN RETURN NEW; END IF;
 BEGIN
  INSERT INTO public.profiles(id,email,first_name,status,branches,is_subscribed)
  VALUES(NEW.id,NEW.email,COALESCE(NEW.raw_user_meta_data->>'first_name',split_part(NEW.email,'@',1)),'active','["trellis.sproutify.app"]'::jsonb,true)
  ON CONFLICT(id) DO NOTHING;
 EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'handle_new_user: profiles insert skipped for % (%): %',NEW.email,NEW.id,SQLERRM;
 END;
 UPDATE public.trellis_users SET auth_user_id=NEW.id,status='active',updated_at=now()
 WHERE lower(email)=lower(NEW.email) AND auth_user_id IS NULL;
 RETURN NEW;
END;
$function$;
