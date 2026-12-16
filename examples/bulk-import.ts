// Creates users for an existing user base in one streamed call:
// `node examples/bulk-import.ts <count> <idempotency key>`. A repeated run
// with the same key and count creates no user twice, and yields the IDs the
// key already created first; the IDs are therefore kept as a set. The client
// is configured from the environment, as in quick-start.ts.

import { Client } from "@ydentifi/client";

const [count, key] = process.argv.slice(2);
if (count === undefined || key === undefined) {
  throw new Error("usage: node examples/bulk-import.ts <count> <idempotency key>");
}

const client = new Client();
try {
  // A stream has no timeout of its own, so this one is given a deadline an
  // hour away. A run that the deadline ends keeps the users created by then,
  // and a repeated run with the same key creates the rest.
  const ids = new Set<string>();
  const deadline = new Date(Date.now() + 3_600_000);
  for await (const id of client.bulkCreateUsers(Number(count), key, { deadline })) {
    ids.add(id);
  }
  // Fewer IDs than the count means that the relying party's user cap stopped
  // the creation; once the cap is raised, the same key creates the rest.
  console.log(`${ids.size} of ${count} users`);
} finally {
  client.close();
}
