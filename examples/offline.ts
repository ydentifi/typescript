// Issues a challenge of the offline ceremony and submits the code the user
// typed: `node examples/offline.ts <opaque ID>`. The client is configured from
// the environment, as in quick-start.ts.

import { createInterface } from "node:readline/promises";

import {
  AnswerMode,
  AuthStrength,
  ChallengeStatus,
  Client,
  ErrorReason,
  FailedPreconditionError,
  MalformedOfflineAnswerError,
  type Challenge,
} from "@ydentifi/client";

/** Issues the challenge, or returns `undefined` when no device of the user can answer offline. */
async function issue(client: Client, opaqueId: string): Promise<Challenge | undefined> {
  try {
    return await client.issueAuthChallenge({
      opaqueId,
      context: "Withdrawal of 200 EUR at terminal 4",
      minStrength: AuthStrength.BIOMETRIC,
      answerMode: AnswerMode.OFFLINE,
    });
  } catch (err) {
    if (err instanceof FailedPreconditionError && err.reason === ErrorReason.NO_OFFLINE_DEVICE_FOR_USER) {
      // No attempt was spent, and the user is asked by the online ceremony or
      // by TOTP instead.
      console.error("no device of the user can answer offline: the user is asked online or by TOTP instead");
      return undefined;
    }
    throw err;
  }
}

/** Submits the code, or returns `undefined` when its form is refused before anything is sent. */
async function submit(
  client: Client,
  challengeId: string,
  deviceId: string,
  code: string,
): Promise<ChallengeStatus | undefined> {
  try {
    return await client.submitOfflineAnswer(challengeId, deviceId, { code });
  } catch (err) {
    if (err instanceof MalformedOfflineAnswerError) {
      // Nothing was sent, and the challenge is still open.
      console.log(`the code is not 8 digits: ${err.message}`);
      return undefined;
    }
    throw err;
  }
}

const [opaqueId] = process.argv.slice(2);
if (opaqueId === undefined) {
  throw new Error("usage: node examples/offline.ts <opaque ID>");
}

const client = new Client();
try {
  const challenge = await issue(client, opaqueId);
  if (challenge === undefined) {
    process.exitCode = 1;
  } else {
    // An offline challenge has at least one target; with two or more, the
    // user picks the phone. The terminal shows the chosen target's symbol as
    // a QR code, and keeps the challenge and the target with the terminal's
    // own session.
    const [target] = challenge.offlineTargets;
    if (target === undefined) {
      throw new Error("the challenge has no target");
    }
    console.log(target.qrEncoded);

    // The code the user typed at the terminal. The phone shows it as two
    // halves of 4 digits with a space between them; the code is sent without
    // spaces.
    const terminal = createInterface({ input: process.stdin, output: process.stdout });
    const code = (await terminal.question("code: ")).replace(/ /g, "");
    terminal.close();

    const status = await submit(client, challenge.challengeId, target.deviceId, code);
    if (status === ChallengeStatus.APPROVED) {
      console.log("approved: access is granted");
    } else if (status !== undefined) {
      console.log(`not approved: ${status}`);
    }
  }
} finally {
  client.close();
}
