// Checks a TOTP code a user typed: `node examples/totp.ts <opaque ID> <code>`.
// A code works once, and a wrong one spends an attempt. The client is
// configured from the environment, as in quick-start.ts.

import { Client, TOTPLockedError } from "@ydentifi/client";

const [opaqueId, code] = process.argv.slice(2);
if (opaqueId === undefined || code === undefined) {
  throw new Error("usage: node examples/totp.ts <opaque ID> <code>");
}

const client = new Client();
try {
  const valid = await client.verifyUserTotp(opaqueId, code);
  console.log(valid ? "the code is valid" : "the code is wrong, or already used");
} catch (err) {
  if (!(err instanceof TOTPLockedError)) {
    throw err;
  }
  console.log("codes are locked after 100 wrong codes; a new secret lifts the lock");
} finally {
  client.close();
}
