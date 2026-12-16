// Creates a user and reads it back: `node examples/quick-start.ts`. The
// client is configured from the environment: YDFI_SERVER_ADDR,
// YDFI_TLS_CERT_PATH, YDFI_TLS_KEY_PATH and YDFI_TLS_CA_PATH, with
// YDFI_SERVER_NAME for an IP address.

import { Client } from "@ydentifi/client";

const client = new Client();
try {
  const opaqueId = await client.createUser();
  const user = await client.getUser(opaqueId);
  console.log(`${user.opaqueId} is ${user.status}, created at ${user.createdAt.toISOString()}`);
} finally {
  client.close();
}
