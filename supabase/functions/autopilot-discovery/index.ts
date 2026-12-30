import { handle } from './handler.ts';

declare const EdgeRuntime: { waitUntil(task: Promise<void>): void };

Deno.serve((request) =>
  handle(request, {
    env: (name) => Deno.env.get(name),
    waitUntil: (task) => EdgeRuntime.waitUntil(task),
    fetchFn: fetch,
  })
);
