// Issues an enrollment invite for a user's phone:
// `node examples/enroll.ts <opaque ID>`. The invite's QR payload is shown to
// the user as a QR code, which the Ydentifi app scans; this example prints
// its length only, since it is a secret. The client is configured from the
// environment, as in quick-start.ts.

import { Client, DeviceLimitReachedError } from "@ydentifi/client";

/**
 * Returns text that is safe to print on a terminal: each character other than
 * printable ASCII, a control character such as ESC included, becomes "?".
 */
function printable(text: string): string {
  return text.replace(/[^ -~]/gu, "?");
}

const [opaqueId] = process.argv.slice(2);
if (opaqueId === undefined) {
  throw new Error("usage: node examples/enroll.ts <opaque ID>");
}

const client = new Client();
try {
  const invite = await client.issueEnrollmentInvite({ opaqueId, ttlSeconds: 300 });
  console.log(`a QR payload of ${invite.qrPayload.byteLength} bytes, valid until ${invite.expiresAt.toISOString()}`);
} catch (err) {
  if (!(err instanceof DeviceLimitReachedError)) {
    throw err;
  }
  // The user chooses a device to remove; it is revoked, and the invite is
  // issued again.
  for (const device of await client.listDevicesForUser(opaqueId)) {
    // The model is the phone's own claim, which the server does not check.
    console.log(`${device.deviceId} ${printable(device.model)} ${device.status}`);
  }
} finally {
  client.close();
}
