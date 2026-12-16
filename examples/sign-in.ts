// Issues a challenge to a user's phones and waits for its outcome:
// `node examples/sign-in.ts <opaque ID>`. The client is configured from the
// environment, as in quick-start.ts.

import {
  AuthStrength,
  ChallengeStatus,
  ChallengeTooSoonError,
  Client,
  NotFoundError,
  isTerminal,
  type Challenge,
} from "@ydentifi/client";

/** Issues the challenge, or returns `undefined` when the user cannot be asked. */
async function issue(client: Client, opaqueId: string): Promise<Challenge | undefined> {
  try {
    return await client.issueAuthChallenge({
      opaqueId,
      context: "Approve sign-in at ACME",
      minStrength: AuthStrength.DEVICE_ACCESS,
    });
  } catch (err) {
    if (err instanceof ChallengeTooSoonError) {
      console.log(`a challenge is already open; retry at ${err.autoExpiresAt?.toISOString()}`);
      return undefined;
    }
    if (err instanceof NotFoundError) {
      console.log(`no such user, or no enrolled phone: ${err.reason}`);
      return undefined;
    }
    throw err;
  }
}

const [opaqueId] = process.argv.slice(2);
if (opaqueId === undefined) {
  throw new Error("usage: node examples/sign-in.ts <opaque ID>");
}

const client = new Client();
try {
  const challenge = await issue(client, opaqueId);
  if (challenge !== undefined) {
    // The default lifetime is 60 seconds, and the server ends an unanswered
    // wait 5 seconds after the expiry: 70 seconds bound the wait.
    for await (const frame of client.awaitChallenge(challenge.challengeId, { timeout: 70_000 })) {
      switch (frame.status) {
        case ChallengeStatus.APPROVED:
          console.log("approved: access is granted");
          break;
        case ChallengeStatus.DENIED:
          console.log(`declined: ${frame.declineReason}`);
          break;
        case ChallengeStatus.REJECTED:
          console.log(`refused by a check: ${frame.verificationFailure}`);
          break;
        default:
          console.log(isTerminal(frame.status) ? `ended: ${frame.status}` : frame.status);
      }
    }
  }
} finally {
  client.close();
}
