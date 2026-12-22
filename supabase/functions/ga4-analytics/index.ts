import { importPKCS8, SignJWT } from "npm:jose@6.3.1";
import { cors, requireTrellisUser } from "../_shared/posthog.ts";
import { findReportingBranch } from "../_shared/reporting-branch.ts";
import { createGA4Handler } from "./handler.mjs";

const tokenUrl = "https://oauth2.googleapis.com/token";

// Use only the service account's email and signing key. Endpoints and scopes
// are fixed here, never supplied by the browser or by a credentials file.
async function getAccessToken(): Promise<string> {
  const config = JSON.parse(Deno.env.get("FRONTAGEIQ_GA4_SERVICE_ACCOUNT") || "{}");
  if (typeof config.client_email !== "string" ||
      !/^[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/.test(config.client_email) ||
      typeof config.private_key !== "string") throw new Error("GA4 credentials unavailable");
  const privateKey = await importPKCS8(config.private_key, "RS256");
  const assertion = await new SignJWT({ scope: "https://www.googleapis.com/auth/analytics.readonly" })
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer(config.client_email)
    .setAudience(tokenUrl)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(privateKey);
  const result = await fetch(tokenUrl, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(8_000),
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion,
    }),
  });
  if (!result.ok) throw new Error("GA4 authentication unavailable");
  const data = await result.json();
  if (typeof data?.access_token !== "string" || !data.access_token) throw new Error("No GA4 access");
  return data.access_token;
}

Deno.serve(createGA4Handler({
  cors,
  authorize: requireTrellisUser,
  findBranch: findReportingBranch,
  getAccessToken,
}));
