import { handle } from './delivery.mjs';

declare const EdgeRuntime: { waitUntil(task: Promise<void>): void };

Deno.serve((request) =>
  handle(request, {
    env: (name: string) => Deno.env.get(name),
    waitUntil: (task: Promise<void>) => EdgeRuntime.waitUntil(task),
    fetchFn: fetch,
  })
);
