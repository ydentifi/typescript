// One call of each endpoint of the service, with typical arguments, for the
// tests that run a check on every endpoint. A stream is read to its end.

import { randomUUID } from "node:crypto";
import type { CallOptions, Client } from "../../src/index.js";

/** An opaque ID of the right form that no user has. */
export const MISSING_USER = "0".repeat(64);

/** A device ID of the right form that no device has. */
export const MISSING_DEVICE = "00000000-0000-4000-8000-000000000000";

/** A challenge ID of the right form that no challenge has. */
export const MISSING_CHALLENGE = "01ARZ3NDEKTSV4RRFFQ69G5FAV";

/** Reads a stream to its end and returns its items. */
export async function drain<T>(stream: AsyncIterable<T>): Promise<T[]> {
  const items: T[] = [];
  for await (const item of stream) {
    items.push(item);
  }
  return items;
}

/** A call of an endpoint, by the name the bindings give it. */
export type Call = (client: Client, options?: CallOptions) => Promise<unknown>;

/** The idempotency key of the bulk create of EVERY_ENDPOINT, unique to the run. */
const EVERY_ENDPOINT_KEY = `sdk-ts-every-endpoint-${randomUUID()}`;

/** One call of each endpoint, by the endpoint's name in the bindings. */
export const EVERY_ENDPOINT: Readonly<Record<string, Call>> = {
  createUser: (c, o) => c.createUser(o),
  bulkCreateUsers: (c, o) => drain(c.bulkCreateUsers(3, EVERY_ENDPOINT_KEY, o)),
  getUser: (c, o) => c.getUser(MISSING_USER, o),
  exportUsers: (c, o) => drain(c.exportUsers(null, o)),
  updateUserStatus: (c, o) => c.updateUserStatus(MISSING_USER, "LOCKED", o),
  deleteUser: (c, o) => c.deleteUser(MISSING_USER, o),
  unlockUserRequestLimits: (c, o) => c.unlockUserRequestLimits(MISSING_USER, o),
  listDevicesForUser: (c, o) => c.listDevicesForUser(MISSING_USER, o),
  revokeDevice: (c, o) => c.revokeDevice(MISSING_USER, MISSING_DEVICE, o),
  banDevice: (c, o) => c.banDevice(MISSING_USER, MISSING_DEVICE, "a test ban", o),
  unbanDevice: (c, o) => c.unbanDevice(MISSING_USER, { deviceId: MISSING_DEVICE }, o),
  listActiveChallenges: (c, o) => c.listActiveChallenges(MISSING_USER, o),
  issueUserTotpEnrollment: (c, o) => c.issueUserTotpEnrollment(MISSING_USER, false, o),
  verifyUserTotp: (c, o) => c.verifyUserTotp(MISSING_USER, "123456", o),
  issueEnrollmentInvite: (c, o) => c.issueEnrollmentInvite({ opaqueId: MISSING_USER }, o),
  issueRecoveryInvite: (c, o) => c.issueRecoveryInvite({ opaqueId: MISSING_USER }, o),
  issueAuthChallenge: (c, o) =>
    c.issueAuthChallenge({ opaqueId: MISSING_USER, context: "Approval of a test sign-in request", minStrength: "DEVICE_ACCESS" }, o),
  awaitChallenge: (c, o) => drain(c.awaitChallenge(MISSING_CHALLENGE, o)),
  submitOfflineAnswer: (c, o) => c.submitOfflineAnswer(MISSING_CHALLENGE, MISSING_DEVICE, { code: "12345678" }, o),
};

/** The text with no UTF-8 encoding that SDK-060 passes: a lone surrogate. */
const LONE = "\ud800";

/**
 * Each string input of each endpoint set, in turn, to text with no UTF-8
 * encoding, with the other inputs typical: the endpoint, the input, and the
 * call. The code and the answer text of `submitOfflineAnswer` are not among
 * them: they are an offline answer of the wrong form (SDK-062).
 */
export const EVERY_STRING_INPUT: readonly [string, string, (client: Client) => Promise<unknown>][] = [
  ["bulkCreateUsers", "idempotencyKey", (c) => drain(c.bulkCreateUsers(3, LONE))],
  ["getUser", "opaqueId", (c) => c.getUser(LONE)],
  ["exportUsers", "startAfterId", (c) => drain(c.exportUsers(LONE))],
  ["updateUserStatus", "opaqueId", (c) => c.updateUserStatus(LONE, "LOCKED")],
  ["deleteUser", "opaqueId", (c) => c.deleteUser(LONE)],
  ["unlockUserRequestLimits", "opaqueId", (c) => c.unlockUserRequestLimits(LONE)],
  ["listDevicesForUser", "opaqueId", (c) => c.listDevicesForUser(LONE)],
  ["revokeDevice", "opaqueId", (c) => c.revokeDevice(LONE, MISSING_DEVICE)],
  ["revokeDevice", "deviceId", (c) => c.revokeDevice(MISSING_USER, LONE)],
  ["banDevice", "opaqueId", (c) => c.banDevice(LONE, MISSING_DEVICE, "a test ban")],
  ["banDevice", "deviceId", (c) => c.banDevice(MISSING_USER, LONE, "a test ban")],
  ["banDevice", "reason", (c) => c.banDevice(MISSING_USER, MISSING_DEVICE, LONE)],
  ["unbanDevice", "opaqueId", (c) => c.unbanDevice(LONE, { deviceId: MISSING_DEVICE })],
  ["unbanDevice", "phone.deviceId", (c) => c.unbanDevice(MISSING_USER, { deviceId: LONE })],
  ["unbanDevice", "phone.permanentId", (c) => c.unbanDevice(MISSING_USER, { permanentId: LONE })],
  ["listActiveChallenges", "opaqueId", (c) => c.listActiveChallenges(LONE)],
  ["issueUserTotpEnrollment", "opaqueId", (c) => c.issueUserTotpEnrollment(LONE, false)],
  ["verifyUserTotp", "opaqueId", (c) => c.verifyUserTotp(LONE, "123456")],
  ["verifyUserTotp", "code", (c) => c.verifyUserTotp(MISSING_USER, LONE)],
  ["issueEnrollmentInvite", "opaqueId", (c) => c.issueEnrollmentInvite({ opaqueId: LONE })],
  ["issueEnrollmentInvite", "context", (c) => c.issueEnrollmentInvite({ opaqueId: MISSING_USER, context: LONE })],
  ["issueRecoveryInvite", "opaqueId", (c) => c.issueRecoveryInvite({ opaqueId: LONE })],
  ["issueRecoveryInvite", "context", (c) => c.issueRecoveryInvite({ opaqueId: MISSING_USER, context: LONE })],
  [
    "issueAuthChallenge",
    "opaqueId",
    (c) => c.issueAuthChallenge({ opaqueId: LONE, context: "Approval of a test sign-in request", minStrength: "DEVICE_ACCESS" }),
  ],
  [
    "issueAuthChallenge",
    "context",
    (c) => c.issueAuthChallenge({ opaqueId: MISSING_USER, context: `Approval ${LONE}`, minStrength: "DEVICE_ACCESS" }),
  ],
  [
    "issueAuthChallenge",
    "challengeId",
    (c) =>
      c.issueAuthChallenge({
        opaqueId: MISSING_USER,
        context: "Approval of a test sign-in request",
        minStrength: "DEVICE_ACCESS",
        challengeId: LONE,
      }),
  ],
  ["awaitChallenge", "challengeId", (c) => drain(c.awaitChallenge(LONE))],
  ["submitOfflineAnswer", "challengeId", (c) => c.submitOfflineAnswer(LONE, MISSING_DEVICE, { code: "12345678" })],
  ["submitOfflineAnswer", "deviceId", (c) => c.submitOfflineAnswer(MISSING_CHALLENGE, LONE, { code: "12345678" })],
];
