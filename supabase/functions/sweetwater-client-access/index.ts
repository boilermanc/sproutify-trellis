import { createClient } from "https://esm.sh/@supabase/supabase-js@2.90.1";
const url=Deno.env.get("SUPABASE_URL")!;
const key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const cors={"Access-Control-Allow-Origin":"https://sweetwater.technology","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS","Vary":"Origin"};
const reply=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS") return new Response(null,{status:204,headers:cors});
 if(req.method!=="POST") return reply(405,{error:"Method not allowed"});
 const admin=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
 const bearer=req.headers.get("authorization")?.replace(/^Bearer /i,"")||"";
 const {data:{user},error}=await admin.auth.getUser(bearer);
 if(error||!user||user.role!=="authenticated") return reply(403,{error:"Staff access required"});
 const caller=createClient(url,key,{global:{headers:{Authorization:"Bearer "+bearer}},auth:{persistSession:false,autoRefreshToken:false}});
 const access=await caller.rpc("sw_signalscout_can_access");
 if(access.error||access.data!==true) return reply(403,{error:"Staff access required"});
 try {
  const body=await req.json();
  const email=typeof body.email==="string"?body.email.trim().toLowerCase():"";
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||! /^[0-9a-f-]{36}$/i.test(body.project_id||"")) return reply(400,{error:"Enter a valid email and saved project."});
  const project=await admin.from("sw_client_projects").select("id").eq("id",body.project_id).maybeSingle();
  if(project.error||!project.data) return reply(400,{error:"Save the client project update first."});
  let account=(await admin.from("sw_client_accounts").select("user_id").eq("email",email).maybeSingle()).data;
  if(!account){
   // Never convert an existing internal identity. Duplicate emails fail safely in Auth.
   const response=await fetch(url+"/auth/v1/admin/users",{method:"POST",headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify({email,role:"sw_portal_client",email_confirm:false,app_metadata:{sweetwater_client:true},user_metadata:{signup_source:"sweetwater_client"}})});
   if(!response.ok) return reply(409,{error:"This email already has an account or could not be added. Existing internal accounts cannot be converted into client accounts."});
   const created=await response.json();
   const saved=await admin.from("sw_client_accounts").insert({user_id:created.id,email}).select("user_id").single();
   if(saved.error) return reply(500,{error:"Account was created but access was not assigned. Contact your administrator."});
   account=saved.data;
  }
  const checked=await admin.auth.admin.getUserById(account.user_id);
  if(checked.error||checked.data.user?.role!=="sw_portal_client") return reply(409,{error:"This account is not a client account."});
  const assigned=await admin.from("sw_client_project_access").upsert({project_id:body.project_id,user_id:account.user_id});
  if(assigned.error) return reply(500,{error:"Project access could not be saved."});
  return reply(200,{ok:true,message:"Access saved. The client can request an emailed code at sweetwater.technology/portal."});
 }catch{return reply(400,{error:"Unable to process the request."});}
});
