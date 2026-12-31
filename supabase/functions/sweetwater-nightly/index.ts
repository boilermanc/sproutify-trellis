// deno-lint-ignore no-import-prefix -- This Edge bundle is deployed without an import map.
import { createRemoteJWKSet, jwtVerify } from 'npm:jose@6.3.1';
import { audience, createHandler, issuer } from './handler.ts';

// Supabase's built-in JWT verifier is disabled for this function only.
// The caller presents GitHub Actions OIDC, never a user or service credential.
const github = createRemoteJWKSet(new URL('/.well-known/jwks', issuer));
Deno.serve(createHandler({
  hubUrl: Deno.env.get('SUPABASE_URL') ?? '',
  serviceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  mail: {
    from: Deno.env.get('AI_VISIBILITY_EMAIL_FROM')?.trim() ?? '',
    to: Deno.env.get('SW_MORNING_RECIPIENT')?.trim() ?? '',
    key: Deno.env.get('RESEND_API_KEY')?.trim() ?? '',
  },
  async verify(value) {
    const { payload } = await jwtVerify(value, github, {
      issuer, audience, algorithms: ['RS256'], requiredClaims: ['exp', 'iat', 'sub'],
      maxTokenAge: '5m', clockTolerance: 5,
    });
    return payload;
  },
}));
