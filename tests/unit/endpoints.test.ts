// The client's methods, which need no server and open no socket: one method
// for each call of the service and no other, the package's public names, and
// the refusals each method makes before anything is sent.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import * as sdk from "../../src/index.js";
import {
  CancelledError,
  Client,
  type ClientOptions,
  DeadlineExceededError,
  ErrorReason,
  InvalidArgumentError,
  MalformedOfflineAnswerError,
  YdentifiError,
} from "../../src/index.js";
import { IdentityServiceService } from "../../src/proto/protos/identity/identity_service.js";
import { EVERY_ENDPOINT, EVERY_STRING_INPUT, MISSING_CHALLENGE, MISSING_DEVICE, MISSING_USER, drain } from "../support/calls.js";
import { makeCa, makeCertificate } from "../support/certs.js";

const ca = makeCa();
const rp = makeCertificate({ commonName: "rp" }, ca);

/**
 * A client of a closed local port. Every test that uses it ends its calls
 * before they are sent, so no connection is attempted.
 */
function client(extra: ClientOptions = {}): Client {
  return new Client({
    serverAddr: "127.0.0.1:1",
    serverName: "localhost",
    certPem: rp.cert,
    keyPem: rp.key,
    caPem: ca.cert,
    ...extra,
  });
}

/** Awaits a rejection and returns its error, with the milliseconds it took. */
async function rejection(promise: Promise<unknown>): Promise<{ err: YdentifiError; ms: number }> {
  const started = performance.now();
  try {
    await promise;
  } catch (err) {
    assert.ok(err instanceof YdentifiError, `not a YdentifiError: ${String(err)}`);
    return { err, ms: performance.now() - started };
  }
  assert.fail("the call succeeded");
}

/** Asserts a local refusal of an argument: an InvalidArgumentError with no code, reason or field, at once. */
function assertLocalRefusal(what: string, refused: { err: YdentifiError; ms: number }, kind = InvalidArgumentError): void {
  const { err, ms } = refused;
  assert.ok(err instanceof kind, `${what}: ${err.name}: ${err.message}`);
  assert.equal(err.code, undefined, what);
  assert.equal(err.reason, ErrorReason.UNSPECIFIED, what);
  assert.equal(err.field, undefined, what);
  assert.ok(ms < 100, `${what}: ${ms} ms`);
}

describe("the public surface", () => {
  test("every call of the service has a method of the same name, and the client has no other public method", () => {
    const calls = Object.keys(IdentityServiceService).sort();
    assert.equal(calls.length, 19, "the bindings name 19 calls");
    const methods = Object.getOwnPropertyNames(Client.prototype).filter((name) => name !== "constructor");
    for (const call of calls) {
      assert.ok(methods.includes(call), `no Client method for ${call}`);
    }
    assert.deepEqual(methods.sort(), [...calls, "close"].sort());
    assert.deepEqual(Object.keys(EVERY_ENDPOINT).sort(), calls, "the tests' table of calls names every call");
  });

  test("the package exports the client, the errors, the enums, isTerminal and VERSION, and nothing else at run time", () => {
    const errors = [
      "AbortedError", "AlreadyExistsError", "CancelledError", "ChallengeTooSoonError", "ConfigurationError",
      "DeadlineExceededError", "DeviceLimitReachedError", "FailedPreconditionError", "InternalError",
      "InvalidArgumentError", "MalformedOfflineAnswerError", "MalformedResponseError", "NotFoundError",
      "PermissionDeniedError", "ResourceExhaustedError", "TOTPLockedError", "UnauthenticatedError",
      "UnavailableError", "UnimplementedError", "YdentifiError",
    ];
    const enums = [
      "AnswerMode", "AuthStrength", "ChallengeExpression", "ChallengeStatus", "DeclineReason", "DevicePlatform",
      "DeviceStatus", "ErrorReason", "LocationAccuracy", "LocationBucket", "LocationEnforcement", "UserStatus",
      "VerificationFailure",
    ];
    assert.deepEqual(Object.keys(sdk).sort(), ["Client", ...errors, ...enums, "VERSION", "isTerminal"].sort());
  });
});

describe("a call that cannot start", () => {
  test("SDK-045: a deadline already passed, a timeout of 0 and an aborted signal end every call at once", async () => {
    const c = client();
    try {
      for (const [name, call] of Object.entries(EVERY_ENDPOINT)) {
        for (const options of [{ deadline: new Date(Date.now() - 1) }, { timeout: 0 }]) {
          const { err, ms } = await rejection(call(c, options));
          assert.ok(err instanceof DeadlineExceededError, `${name}: ${err.name}`);
          assert.equal(err.code, 4);
          assert.ok(ms < 100, `${name}: ${ms} ms`);
        }
        const reason = new Error("the user left");
        const { err, ms } = await rejection(call(c, { signal: AbortSignal.abort(reason) }));
        assert.ok(err instanceof CancelledError, `${name}: ${err.name}`);
        assert.equal(err.code, 1);
        assert.equal(err.cause, reason);
        assert.ok(ms < 100, `${name}: ${ms} ms`);
        const timedOut = AbortSignal.abort(new DOMException("timed out", "TimeoutError"));
        assert.ok((await rejection(call(c, { signal: timedOut }))).err instanceof DeadlineExceededError, name);
      }
    } finally {
      c.close();
    }
  });

  test("SDK-044: every call after close is cancelled at once", async () => {
    const c = client();
    c.close();
    for (const [name, call] of Object.entries(EVERY_ENDPOINT)) {
      const { err, ms } = await rejection(call(c));
      assert.ok(err instanceof CancelledError, `${name}: ${err.name}`);
      assert.equal(err.message, "the client is closed");
      assert.ok(ms < 100, `${name}: ${ms} ms`);
    }
  });

  test("a stream ends after its error", async () => {
    const c = client();
    c.close();
    const streams = [c.bulkCreateUsers(3, "key"), c.exportUsers(), c.awaitChallenge(MISSING_CHALLENGE)];
    for (const stream of streams) {
      await assert.rejects(stream.next(), CancelledError);
      assert.deepEqual(await stream.next(), { done: true, value: undefined });
    }
  });

  test("call options of the wrong kind are refused on every endpoint", async () => {
    const c = client();
    try {
      for (const [name, call] of Object.entries(EVERY_ENDPOINT)) {
        for (const options of [{ timeout: -1 }, { deadline: 5 }, { signal: {} }, "fast"]) {
          assertLocalRefusal(`${name} ${JSON.stringify(options)}`, await rejection(call(c, options as never)));
        }
      }
    } finally {
      c.close();
    }
  });
});

describe("local refusals", () => {
  test("SDK-060: every string input with no UTF-8 encoding is refused before anything is sent", async () => {
    const c = client();
    try {
      const endpoints = new Set<string>();
      for (const [endpoint, input, call] of EVERY_STRING_INPUT) {
        endpoints.add(endpoint);
        assertLocalRefusal(`${endpoint} ${input}`, await rejection(call(c)));
      }
      // Every endpoint with a string input is in the table; CreateUser has none.
      assert.deepEqual([...endpoints, "createUser"].sort(), Object.keys(EVERY_ENDPOINT).sort());
      for (const answer of [{ code: "1234567\ud800" }, { answerText: `YOA:${"0".repeat(119)}\udc00` }]) {
        const refused = await rejection(c.submitOfflineAnswer(MISSING_CHALLENGE, MISSING_DEVICE, answer));
        assertLocalRefusal(JSON.stringify(answer), refused, MalformedOfflineAnswerError);
        assert.match(refused.err.message, /no UTF-8 encoding/);
      }
    } finally {
      c.close();
    }
  });

  test("SDK-061: a number the wire type cannot hold is refused before anything is sent", async () => {
    const c = client();
    const context = "Approval of a test sign-in request";
    const numbers = [-1, 2 ** 32, 1.5, Number.NaN, Number.POSITIVE_INFINITY];
    try {
      for (const n of numbers) {
        const cases: [string, () => Promise<unknown>][] = [
          ["count", () => drain(c.bulkCreateUsers(n, "key"))],
          ["enrolment ttlSeconds", () => c.issueEnrollmentInvite({ opaqueId: MISSING_USER, ttlSeconds: n })],
          ["recovery ttlSeconds", () => c.issueRecoveryInvite({ opaqueId: MISSING_USER, ttlSeconds: n })],
          ["challenge ttlSeconds", () => c.issueAuthChallenge({ opaqueId: MISSING_USER, context, minStrength: "BIOMETRIC", ttlSeconds: n })],
          ["matchCode", () => c.issueAuthChallenge({ opaqueId: MISSING_USER, context, minStrength: "BIOMETRIC", matchCode: n })],
          [
            "radiusMeters",
            () =>
              c.issueAuthChallenge({
              opaqueId: MISSING_USER,
              context,
              minStrength: "BIOMETRIC",
              locationConstraint: { latitude: 0, longitude: 0, radiusMeters: n, enforcement: "ADVISORY" },
            }),
          ],
        ];
        for (const [what, call] of cases) {
          assertLocalRefusal(`${what} ${n}`, await rejection(call()));
        }
      }
      assertLocalRefusal("count as text", await rejection(drain(c.bulkCreateUsers("3" as never, "key"))));
    } finally {
      c.close();
    }
  });

  test("arguments of the wrong kind are refused before anything is sent", async () => {
    const c = client();
    const context = "Approval of a test sign-in request";
    try {
      const cases: [string, () => Promise<unknown>][] = [
        ["a status that is no name", () => c.updateUserStatus(MISSING_USER, "LOCK" as never)],
        ["a status given as its number", () => c.updateUserStatus(MISSING_USER, 2 as never)],
        ["UNKNOWN_ past 32 bits", () => c.updateUserStatus(MISSING_USER, "UNKNOWN_2147483648")],
        ["reuseExisting as text", () => c.issueUserTotpEnrollment(MISSING_USER, "yes" as never)],
        ["no invite request", () => c.issueEnrollmentInvite(null as never)],
        ["context as a number", () => c.issueRecoveryInvite({ opaqueId: MISSING_USER, context: 42 as never })],
        ["no challenge request", () => c.issueAuthChallenge(undefined as never)],
        ["no minimum strength", () => c.issueAuthChallenge({ opaqueId: MISSING_USER, context } as never)],
        ["an answer mode that is no name", () => c.issueAuthChallenge({ opaqueId: MISSING_USER, context, minStrength: "BIOMETRIC", answerMode: "ONLINE" as never })],
        [
          "a latitude as text",
          () =>
            c.issueAuthChallenge({
            opaqueId: MISSING_USER,
            context,
            minStrength: "BIOMETRIC",
            locationConstraint: { latitude: "42" as never, longitude: 0, radiusMeters: 500, enforcement: "ADVISORY" },
          }),
        ],
        [
          "an enforcement that is no name",
          () =>
            c.issueAuthChallenge({
            opaqueId: MISSING_USER,
            context,
            minStrength: "BIOMETRIC",
            locationConstraint: { latitude: 0, longitude: 0, radiusMeters: 500, enforcement: "STRICT" as never },
          }),
        ],
        ["no phone", () => c.unbanDevice(MISSING_USER, null as never)],
        ["an opaque ID that is no string", () => c.deleteUser(42 as never)],
        ["an opaque ID of null", () => c.getUser(null as never)],
      ];
      for (const [what, call] of cases) {
        assertLocalRefusal(what, await rejection(call()));
      }
      for (const answer of [null, "12345678", {}, { code: 12345678 }]) {
        const refused = await rejection(c.submitOfflineAnswer(MISSING_CHALLENGE, MISSING_DEVICE, answer as never));
        assertLocalRefusal(JSON.stringify(answer), refused, MalformedOfflineAnswerError);
      }
    } finally {
      c.close();
    }
  });

  test("SDK-ERR-011, SDK-VAL-008: an absent text, an absent context and an unban by both IDs or neither pass the local checks", async () => {
    // A timeout of 0 ends a call whose arguments pass the checks before it is
    // sent: no connection is attempted. A refused argument ends it first.
    const c = client({ timeout: 0 });
    const absent = undefined as never;
    try {
      const cases: [string, () => Promise<unknown>][] = [
        ["getUser", () => c.getUser(absent)],
        ["deleteUser", () => c.deleteUser(absent)],
        ["revokeDevice", () => c.revokeDevice(MISSING_USER, absent)],
        ["banDevice", () => c.banDevice(MISSING_USER, MISSING_DEVICE, absent)],
        ["verifyUserTotp", () => c.verifyUserTotp(MISSING_USER, absent)],
        ["issueEnrollmentInvite", () => c.issueEnrollmentInvite({ opaqueId: absent })],
        ["issueAuthChallenge", () => c.issueAuthChallenge({ opaqueId: MISSING_USER, context: absent, minStrength: "BIOMETRIC" })],
        ["unbanDevice, both", () => c.unbanDevice(MISSING_USER, { deviceId: MISSING_DEVICE, permanentId: "p" })],
        ["unbanDevice, neither", () => c.unbanDevice(MISSING_USER, {})],
        ["submitOfflineAnswer", () => c.submitOfflineAnswer(absent, absent, { code: "12345678" })],
      ];
      for (const [what, call] of cases) {
        const { err, ms } = await rejection(call());
        assert.ok(err instanceof DeadlineExceededError, `${what}: ${err.name}: ${err.message}`);
        assert.ok(ms < 100, `${what}: ${ms} ms`);
      }
    } finally {
      c.close();
    }
  });
});
