import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Channel } from '../../services/autopilot/types.ts';

// In-memory rehearsal only. Neither a credential store nor a publisher input.
// Everything except the four observed Page names and existing branch slugs
// (Pera has no branch) is invented here, including ownership and IG links.
const appRefs = new Map([['Fixture app A', '900001'], ['Fixture app B', '900002']]);
const targets = [
  { brand: 'frontageiq', name: 'Frontage IQ', app: 'Fixture app A', pageId: '910001', igId: '920001', branchReady: true },
  { brand: '247-morning-brief', name: '24/7 Morning Brief', app: 'Fixture app B', pageId: '910002', igId: null, branchReady: true },
  { brand: 'sweetwater-technology', name: 'Sweetwater Technology', app: 'Fixture app A', pageId: '910003', igId: '920003', branchReady: true },
  { brand: 'pera', name: 'Pera', app: 'Fixture app B', pageId: '910004', igId: null, branchReady: false },
];
const scopes = {
  facebook: ['pages_show_list', 'pages_read_engagement'],
  instagram: ['pages_show_list', 'pages_read_engagement', 'instagram_basic'],
};
const decision = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('begin'), brand: z.string(), channel: z.enum(['facebook', 'instagram']), app: z.string(),
  }),
  z.strictObject({
    type: z.literal('consent'), state: z.uuid(), approved: z.boolean(),
    pageId: z.string().regex(/^\d+$/), accountId: z.string().regex(/^\d+$/),
  }),
]);

type Target = typeof targets[number];
type Choice = { brand: string; channel: Channel; accountId: string };
type Actor = { id: string; role: string; active: boolean; branches: string[] };
const operator: Actor = { id: 'local-owner', role: 'owner', active: true, branches: targets.map(t => t.brand) };
export type MetaView = {
  targets: Target[];
  scopes: typeof scopes;
  grants: (Choice & { expiresAt: string })[];
  pending?: Target & { state: string; channel: Channel };
  audit: string[];
};

// Simulated server-side provider checks. The browser cannot supply this proof.
function fixtureProof(target: Target, channel: Channel, at: number) {
  return {
    appId: appRefs.get(target.app), pageId: target.pageId, ownsPage: true,
    accountId: channel === 'facebook' ? target.pageId : target.igId,
    linkedIgId: target.igId, eligible: true, scopes: scopes[channel], expiresAt: at + 3600000,
  };
}

export function createMetaRehearsal({ now = Date.now, exchange = fixtureProof } = {}) {
  const pending = new Map<string, { actor: string; target: Target; channel: Channel; until: number }>();
  const grants = new Map<string, { choice: Choice; until: number }>();
  const audit: { branch?: string; event: string }[] = [];
  function authorize(actor: Actor) {
    if (actor.active !== true || !actor.id || !['owner', 'admin'].includes(actor.role)) {
      throw new Error('Only an active owner or admin can rehearse app reuse.');
    }
  }
  function view(actor = operator): MetaView {
    authorize(actor);
    const allowed = (row: { brand: string }) => actor.branches.includes(row.brand);
    return structuredClone({
      targets: targets.filter(allowed), scopes,
      audit: audit.filter(r => !r.branch || actor.branches.includes(r.branch)).map(r => r.event),
      grants: [...grants.values()].filter(g => g.until > now() && allowed(g.choice))
        .map(g => ({ ...g.choice, expiresAt: new Date(g.until).toISOString() })),
    });
  }

  function decide(input: unknown, actor = operator): MetaView {
    const at = now();
    let branch: string | undefined;
    let label = '';
    function record(outcome: string) {
      audit.unshift({ branch, event: `${new Date(at).toISOString()} · ${actor.id} (${actor.role})${label} · ${outcome}` });
      audit.splice(32);
    }
    try {
      authorize(actor);
      const parsed = decision.safeParse(input);
      if (!parsed.success) throw new Error('Invalid fixture selection.');
      const command = parsed.data;
      for (const [key, entry] of pending) if (entry.until <= at) pending.delete(key);
      if (command.type === 'begin') {
        const target = targets.find(t => t.brand === command.brand);
        if (!target || !actor.branches.includes(target.brand)) throw new Error('Branch access denied.');
        const { channel } = command;
        branch = target.brand;
        label = ` · ${target.name} · ${channel} · ${target.app}`;
        if (!target.branchReady) throw new Error('Pera needs its own verified branch before login.');
        if (target.app !== command.app || !appRefs.has(target.app)) throw new Error('Select the app approved for this branch.');
        if (channel === 'instagram' && !target.igId) throw new Error('Link an eligible Instagram account to this Page first.');
        if (pending.size >= 32) throw new Error('Too many open rehearsals. Wait five minutes.');
        const state = randomUUID();
        pending.set(state, { actor: actor.id, target, channel, until: at + 300000 });
        record('Permission review opened');
        return { ...view(actor), pending: { ...target, state, channel } };
      }
      const request = pending.get(command.state);
      pending.delete(command.state);
      if (!request || request.actor !== actor.id) throw new Error('Invalid, used or expired review. Start again.');
      const { target, channel } = request;
      const { brand, app, pageId, igId } = target;
      if (!actor.branches.includes(brand)) throw new Error('Branch access denied.');
      branch = brand;
      label = ` · ${target.name} · ${channel} · ${app}`;
      if (!command.approved) {
        record('Declined');
        return view(actor);
      }
      const accountId = channel === 'facebook' ? pageId : igId;
      if (!accountId || command.pageId !== pageId || command.accountId !== accountId) {
        throw new Error('Selected Page or account does not match this branch.');
      }
      let proof: ReturnType<typeof fixtureProof>;
      try {
        proof = exchange({ ...target }, channel, at);
      } catch {
        // Provider errors can contain credentials or raw callback data.
        throw new Error('Fixture login could not be verified. Start again.');
      }
      if (!proof || !proof.appId || proof.appId !== appRefs.get(app) || proof.ownsPage !== true ||
        proof.pageId !== pageId || proof.accountId !== accountId || !Number.isFinite(proof.expiresAt) ||
        proof.expiresAt <= at || !Array.isArray(proof.scopes) || proof.scopes.length !== scopes[channel].length ||
        !scopes[channel].every(scope => proof.scopes.includes(scope)) ||
        (channel === 'instagram' && (proof.linkedIgId !== igId || proof.eligible !== true))) {
        throw new Error('Fixture login, account ownership, linkage or permissions failed verification.');
      }
      grants.set([brand, app, channel, accountId].join('/'), { choice: { brand, channel, accountId }, until: proof.expiresAt });
      record(`Verified fixture account ${accountId}`);
      return view(actor);
    } catch (error) {
      record('Blocked');
      throw error;
    }
  }
  return { view, decide };
}
