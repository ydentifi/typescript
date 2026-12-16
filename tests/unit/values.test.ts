// The client's values, which need no server: the answers it reads, the
// requests it builds, the names of every enum, and the secrets it keeps out
// of what it prints.

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { format, inspect } from "node:util";

import {
  bulkFrameIds,
  exportPageUsers,
  toActiveChallenge,
  toChallenge,
  toChallengeResult,
  toDevice,
  toEnrollmentInvite,
  toRecoveryInvite,
} from "../../src/convert.js";
import { InvalidArgumentError, MalformedOfflineAnswerError, MalformedResponseError } from "../../src/errors.js";
import * as wire from "../../src/proto/protos/identity/identity.js";
import {
  AnswerMode as WireAnswerMode,
  type IssueAuthChallengeResponse,
} from "../../src/proto/protos/identity/identity_service.js";
import { authChallengeRequest, checkText, inviteRequest, offlineAnswerRequest, unbanRequest } from "../../src/request.js";
import * as types from "../../src/types.js";
import { EnrollmentInvite, RecoveryInvite, TOTPEnrollment, type WireEnum } from "../../src/types.js";

const T = "2030-01-01T00:00:00Z";
const LENIENT = ["2030-01-01 00:00:00Z", "yesterday", "2030-01-01", "2030-01-01T00:00:00", "20300101T000000Z", "2030-01-01T00:00:00+0000"];

/** Asserts that `read` refuses the answer as malformed, naming the field. */
function assertMalformed(field: string, read: () => unknown): void {
  assert.throws(read, (err: Error) => {
    assert.ok(err instanceof MalformedResponseError, `${field}: ${err.name}`);
    assert.equal(err.code, undefined);
    assert.ok(err.message.startsWith(field), `${field}: ${err.message}`);
    return true;
  });
}

function challengeAnswer(fields: Partial<IssueAuthChallengeResponse> = {}): IssueAuthChallengeResponse {
  return { challengeId: "01ARZ3NDEKTSV4RRFFQ69G5FAV", expiresAt: T, answerMode: 0, offlineTargets: [], ...fields };
}

describe("every time of every answer", () => {
  const device = { deviceId: "d", permanentId: "p", platform: 1, status: 1, createdAt: T, lastAuthenticatedAt: "", name: "", deviceModel: "" };
  const frame = {
    status: 1,
    signature: Buffer.alloc(0),
    locationResult: undefined,
    declineReason: 0,
    expression: 0,
    verificationFailure: 0,
    emittedAt: T,
    authStrength: 0,
  };
  const active = {
    challengeId: "c",
    status: 1,
    context: Buffer.from("Approval"),
    locationConstraint: undefined,
    issuedAt: T,
    expiresAt: T,
    deliveredAt: "",
  };
  const invite = { inviteToken: Buffer.from("t"), qrPayload: Buffer.from("q"), expiresAt: T };

  test("SDK-075: a time that is not RFC 3339 is malformed, naming its field", () => {
    for (const bad of LENIENT) {
      assertMalformed("created_at", () => toDevice({ ...device, createdAt: bad }));
      assertMalformed("last_authenticated_at", () => toDevice({ ...device, lastAuthenticatedAt: bad }));
      assertMalformed("emitted_at", () => toChallengeResult({ ...frame, emittedAt: bad }));
      assertMalformed("issued_at", () => toActiveChallenge({ ...active, issuedAt: bad }));
      assertMalformed("expires_at", () => toActiveChallenge({ ...active, expiresAt: bad }));
      assertMalformed("delivered_at", () => toActiveChallenge({ ...active, deliveredAt: bad }));
      assertMalformed("expires_at", () => toEnrollmentInvite({ ...invite, expiresAt: bad }));
      assertMalformed("expires_at", () => toRecoveryInvite({ ...invite, expiresAt: bad, revokedDeviceCount: 0 }));
      assertMalformed("expires_at", () => toChallenge(challengeAnswer({ expiresAt: bad }), 0));
    }
  });

  test("SDK-075: an empty time is undefined where the server may leave it empty, and malformed where it always sends one", () => {
    assert.equal(toDevice(device).lastAuthenticatedAt, undefined);
    assert.equal(toActiveChallenge(active).deliveredAt, undefined);
    // SDK-VAL-005, SDK-VAL-T-ChallengeResult-001, SDK-M-AwaitChallenge-007: a frame always carries emitted_at.
    assertMalformed("emitted_at", () => toChallengeResult({ ...frame, emittedAt: "" }));
    assertMalformed("created_at", () => toDevice({ ...device, createdAt: "" }));
    assertMalformed("issued_at", () => toActiveChallenge({ ...active, issuedAt: "" }));
    assertMalformed("expires_at", () => toEnrollmentInvite({ ...invite, expiresAt: "" }));
    assertMalformed("expires_at", () => toRecoveryInvite({ ...invite, expiresAt: "", revokedDeviceCount: 0 }));
    assertMalformed("expires_at", () => toChallenge(challengeAnswer({ expiresAt: "" }), 0));
  });

  test("SDK-073: answers are read with their enums' names and their times", () => {
    assert.deepEqual(toDevice({ ...device, platform: 2, status: 4, name: "Work phone", deviceModel: "Pixel 9" }), {
      deviceId: "d",
      permanentId: "p",
      platform: "ANDROID",
      status: "BANNED",
      createdAt: new Date(T),
      lastAuthenticatedAt: undefined,
      name: "Work phone",
      model: "Pixel 9",
    });
    const result = toChallengeResult({
      ...frame,
      status: 3,
      expression: 1,
      declineReason: 0,
      verificationFailure: 0,
      authStrength: 2,
      locationResult: { bucket: 1, accuracy: 2 },
      emittedAt: T,
    });
    assert.equal(result.status, "APPROVED");
    assert.equal(result.expression, "APPROVED");
    assert.equal(result.authStrength, "BIOMETRIC");
    assert.deepEqual(result.locationResult, { bucket: "WITHIN_RADIUS", accuracy: "MEDIUM" });
    assert.deepEqual(result.emittedAt, new Date(T));
    const open = toActiveChallenge({
      ...active,
      status: 2,
      deliveredAt: T,
      locationConstraint: { latitude: 48.9, longitude: 2.4, radiusM: 500, enforcement: 2 },
    });
    assert.equal(open.status, "DELIVERED");
    assert.deepEqual(open.locationConstraint, { latitude: 48.9, longitude: 2.4, radiusMeters: 500, enforcement: "REQUIRED" });
    assert.equal(Buffer.from(open.context).toString(), "Approval");
    const recovery = toRecoveryInvite({ ...invite, revokedDeviceCount: 2 });
    assert.ok(recovery instanceof RecoveryInvite);
    assert.equal(recovery.revokedDeviceCount, 2);
  });
});

describe("an issued challenge", () => {
  test("an answer of another answer mode than the request's, by the wire value, is malformed", () => {
    for (const [asked, answered] of [
      [1, 0],
      [0, 1],
      [1, 2],
    ] as const) {
      // A newer server's mode is a number the bindings do not name.
      assertMalformed("answer_mode", () => toChallenge(challengeAnswer({ answerMode: answered as WireAnswerMode }), asked));
    }
    // A mode asked as UNKNOWN_<n> of a value the SDK names is that value's mode.
    const asked = types.answerModeNames.value("UNKNOWN_1");
    assert.equal(asked, 1);
    const offline = toChallenge(challengeAnswer({ answerMode: 1, offlineTargets: [{ device: undefined, qrEncoded: "YOC:1" }] }), 1);
    assert.equal(offline.answerMode, "OFFLINE");
  });

  test("an offline challenge with no usable target is malformed", () => {
    const cases: [string[], string][] = [
      [[], "offline_targets:"],
      [[""], "offline_targets.0.qr_encoded:"],
      [["YOC:"], "offline_targets.0.qr_encoded:"],
      [["YOC:1", "https://example.com/o#YOC:1"], "offline_targets.1.qr_encoded:"],
      [["yoc:1"], "offline_targets.0.qr_encoded:"],
      [["YOC:1a"], "offline_targets.0.qr_encoded:"],
      [["YOC:1\n"], "offline_targets.0.qr_encoded:"],
      [["YOA:1"], "offline_targets.0.qr_encoded:"],
    ];
    for (const [symbols, named] of cases) {
      const answer = challengeAnswer({ answerMode: 1, offlineTargets: symbols.map((qrEncoded) => ({ device: undefined, qrEncoded })) });
      assertMalformed(named, () => toChallenge(answer, WireAnswerMode.ANSWER_MODE_OFFLINE));
    }
  });

  test("an offline challenge carries its targets, and an online one none", () => {
    const every = "YOC:0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";
    const c = toChallenge(
      challengeAnswer({
        answerMode: 1,
        offlineTargets: [
          { device: { deviceId: "d1", name: "Work phone", deviceModel: "iPhone17,4", platform: 1 }, qrEncoded: every },
          { device: undefined, qrEncoded: "YOC:2" },
        ],
      }),
      1,
    );
    assert.deepEqual(c, {
      challengeId: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
      expiresAt: new Date(T),
      answerMode: "OFFLINE",
      offlineTargets: [
        { deviceId: "d1", name: "Work phone", model: "iPhone17,4", platform: "IOS", qrEncoded: every },
        { deviceId: "", name: "", model: "", platform: "UNSPECIFIED", qrEncoded: "YOC:2" },
      ],
    });
    assert.deepEqual(toChallenge(challengeAnswer(), 0).offlineTargets, []);
  });
});

describe("the bytes of an answer", () => {
  test("are copied into a buffer of their own, so that no other bytes can be reached through them", () => {
    // A view into a larger buffer, as the bindings' bytes are into grpc-js's.
    const shared = Buffer.from("other answers' bytes|secret-token|secret-payload|signature|context|");
    const view = (text: string) => shared.subarray(shared.indexOf(text), shared.indexOf(text) + text.length);
    const owns = (bytes: Uint8Array, text: string) => {
      assert.equal(Buffer.from(bytes).toString(), text);
      assert.equal(bytes.byteOffset, 0, text);
      assert.equal(bytes.buffer.byteLength, bytes.byteLength, text);
      assert.notEqual(bytes.buffer, shared.buffer, text);
    };
    const answer = { inviteToken: view("secret-token"), qrPayload: view("secret-payload"), expiresAt: T };
    const invite = toEnrollmentInvite(answer);
    owns(invite.inviteToken, "secret-token");
    owns(invite.qrPayload, "secret-payload");
    const recovery = toRecoveryInvite({ ...answer, revokedDeviceCount: 1 });
    owns(recovery.inviteToken, "secret-token");
    owns(recovery.qrPayload, "secret-payload");
    const result = toChallengeResult({
      status: 3,
      signature: view("signature"),
      locationResult: undefined,
      declineReason: 0,
      expression: 1,
      verificationFailure: 0,
      emittedAt: T,
      authStrength: 2,
    });
    owns(result.signature, "signature");
    const open = toActiveChallenge({
      challengeId: "c",
      status: 1,
      context: view("context"),
      locationConstraint: undefined,
      issuedAt: T,
      expiresAt: T,
      deliveredAt: "",
    });
    owns(open.context, "context");
  });
});

describe("the streams' messages", () => {
  const user = (n: number, createdAt: string) => ({
    opaqueId: n.toString(16).padStart(2, "0").repeat(32),
    status: 1,
    createdAt,
    lastAuthenticatedAt: "",
    lastActivityAt: "",
    totpLocked: false,
  });

  test("a page of an export yields its readable users, then the error of the first that cannot be read", () => {
    const page = exportPageUsers({ users: [user(1, T), user(2, T), user(3, "yesterday"), user(4, T)] });
    const read: string[] = [];
    assert.throws(() => {
      for (const u of page) {
        read.push(u.opaqueId);
      }
    }, MalformedResponseError);
    assert.deepEqual(read, ["01".repeat(32), "02".repeat(32)]);
  });

  test("a frame of a bulk create yields its chunk's IDs, and the summary none", () => {
    assert.deepEqual(bulkFrameIds({ frame: { $case: "chunk", value: { opaqueIds: ["a", "b"], createdTotal: 2 } } }), ["a", "b"]);
    assert.deepEqual(
      bulkFrameIds({ frame: { $case: "summary", value: { requested: 2, created: 2, capped: 0, cappedReason: 0 } } }),
      [],
    );
    assert.deepEqual(bulkFrameIds({ frame: undefined }), []);
  });
});

describe("the names of every enum", () => {
  /** Each table, the enum the bindings generate for it, and the prefix of its wire names. */
  const tables: [string, WireEnum<string>, Record<string, string | number>, string][] = [
    ["UserStatus", types.userStatusNames, wire.UserStatus, "USER_STATUS_"],
    ["DevicePlatform", types.devicePlatformNames, wire.DevicePlatform, "DEVICE_PLATFORM_"],
    ["DeviceStatus", types.deviceStatusNames, wire.DeviceStatus, "DEVICE_STATUS_"],
    ["ChallengeStatus", types.challengeStatusNames, wire.AuthChallengeStatus, "AUTH_CHALLENGE_STATUS_"],
    ["ChallengeExpression", types.challengeExpressionNames, wire.AuthChallengeExpression, "AUTH_CHALLENGE_EXPRESSION_"],
    ["DeclineReason", types.declineReasonNames, wire.DeclineReason, "DECLINE_REASON_"],
    ["VerificationFailure", types.verificationFailureNames, wire.VerificationFailure, "VERIFICATION_FAILURE_"],
    ["AnswerMode", types.answerModeNames, WireAnswerMode, "ANSWER_MODE_"],
    ["AuthStrength", types.authStrengthNames, wire.AuthStrength, "AUTH_STRENGTH_"],
    ["LocationBucket", types.locationBucketNames, wire.LocationBucket, "LOCATION_BUCKET_"],
    ["LocationAccuracy", types.locationAccuracyNames, wire.LocationAccuracy, "LOCATION_ACCURACY_"],
    ["LocationEnforcement", types.locationEnforcementNames, wire.LocationEnforcement, "LOCATION_ENFORCEMENT_"],
  ];

  /** The values an enum the bindings generate defines, each with its name less the prefix. */
  function wireValues(generated: Record<string, string | number>, prefix: string): [string, number][] {
    return Object.entries(generated)
      .filter((entry): entry is [string, number] => typeof entry[1] === "number")
      .map(([wireName, value]) => [wireName.slice(prefix.length), value]);
  }

  test("SDK-071: every value the protos define has its name, the enum object holds those names, and a newer value is UNKNOWN_<n>", () => {
    for (const [name, table, generated, prefix] of tables) {
      const values = wireValues(generated, prefix);
      for (const [short, value] of values) {
        assert.equal(table.name(value), short, `${name}(${value})`);
      }
      const object = (types as unknown as Record<string, Record<string, string>>)[name];
      assert.ok(object !== undefined, `no enum object ${name}`);
      assert.deepEqual(Object.keys(object).sort(), values.map(([short]) => short).sort(), name);
      for (const [key, value] of Object.entries(object)) {
        assert.equal(key, value, `${name}.${key}`);
      }
      const defined = new Set(values.map(([, value]) => value));
      for (let value = Math.min(...defined) - 1; value <= Math.max(...defined) + 1; value++) {
        if (!defined.has(value)) {
          assert.equal(table.name(value), `UNKNOWN_${value}`, `${name}(${value}) has a name the protos do not define`);
        }
      }
      assert.equal(table.name(999), "UNKNOWN_999");
    }
  });

  test("SDK-071: a name, and UNKNOWN_<n> of a 32-bit n, is read back as its wire value; anything else is not", () => {
    for (const [, table, generated, prefix] of tables) {
      for (const [short, value] of wireValues(generated, prefix)) {
        assert.equal(table.value(short), value);
      }
      for (const n of [999, 0, 1, -1, 2_147_483_647, -2_147_483_648]) {
        assert.equal(table.value(`UNKNOWN_${n}`), n);
      }
      for (const bad of ["", "unspecified", "UNKNOWN_", "UNKNOWN_01", "UNKNOWN_2147483648", "UNKNOWN_-2147483649", "UNKNOWN_1.5", 1, null]) {
        assert.equal(table.value(bad), undefined, String(bad));
      }
    }
  });

  test("a value that is not a string is not read as a name, even when its text is one", () => {
    const texts: unknown[] = [["UNKNOWN_1"], { toString: () => "UNKNOWN_1" }, new String("UNKNOWN_1")];
    for (const [name, table] of tables) {
      for (const value of texts) {
        assert.equal(table.value(value), undefined, `${name}: ${String(value)}`);
      }
    }
    for (const minStrength of texts) {
      assert.throws(
        () => authChallengeRequest({ opaqueId: "u", minStrength } as never),
        (err: Error) => err instanceof InvalidArgumentError && err.message.startsWith("minStrength "),
        String(minStrength),
      );
    }
  });
});

describe("the requests the client builds", () => {
  test("a context given as text is sent in UTF-8, and one given as bytes is copied", () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const request = inviteRequest({ opaqueId: "u", context: bytes });
    bytes[0] = 9;
    assert.deepEqual([...request.context], [1, 2, 3]);
    assert.deepEqual(inviteRequest({ opaqueId: "u", context: "Überweisung" }).context, Buffer.from("Überweisung", "utf8"));
    assert.deepEqual(inviteRequest({ opaqueId: "u" }), { opaqueId: "u", ttlSeconds: 0, context: Buffer.alloc(0) });
    assert.deepEqual(inviteRequest({ opaqueId: "u", ttlSeconds: null, context: null }), {
      opaqueId: "u",
      ttlSeconds: 0,
      context: Buffer.alloc(0),
    });
    assert.equal(inviteRequest({ opaqueId: "u", ttlSeconds: 2 ** 32 - 1 }).ttlSeconds, 2 ** 32 - 1);
  });

  test("a challenge's request carries every field, and the server's defaults for those not given", () => {
    assert.deepEqual(authChallengeRequest({ opaqueId: "u", context: "Approval of a sign-in", minStrength: "DEVICE_ACCESS" }), {
      opaqueId: "u",
      ttlSeconds: 0,
      context: Buffer.from("Approval of a sign-in"),
      locationConstraint: undefined,
      minStrength: 1,
      matchCode: 0,
      challengeId: "",
      answerMode: 0,
    });
    const full = authChallengeRequest({
      opaqueId: "u",
      context: new Uint8Array([65, 66]),
      minStrength: "UNKNOWN_7",
      ttlSeconds: 30,
      locationConstraint: { latitude: -90, longitude: 180, radiusMeters: 50, enforcement: "REQUIRED" },
      matchCode: 42,
      challengeId: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
      answerMode: "OFFLINE",
    });
    assert.deepEqual(full, {
      opaqueId: "u",
      ttlSeconds: 30,
      context: Buffer.from("AB"),
      locationConstraint: { latitude: -90, longitude: 180, radiusM: 50, enforcement: 2 },
      minStrength: 7,
      matchCode: 42,
      challengeId: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
      answerMode: 1,
    });
  });

  test("a null answerMode is UNSPECIFIED and a null locationConstraint is no geofence, as when either is left out", () => {
    const absent = authChallengeRequest({ opaqueId: "u", context: "Approval", minStrength: "DEVICE_ACCESS" });
    const nulls = authChallengeRequest({
      opaqueId: "u",
      context: "Approval",
      minStrength: "DEVICE_ACCESS",
      answerMode: null,
      locationConstraint: null,
    });
    assert.equal(nulls.answerMode, 0);
    assert.equal(nulls.locationConstraint, undefined);
    assert.deepEqual(nulls, absent);
  });

  test("SDK-VAL-008: an absent context is sent empty, as an empty one is", () => {
    const empty = authChallengeRequest({ opaqueId: "u", context: "", minStrength: "DEVICE_ACCESS" });
    assert.deepEqual(empty.context, Buffer.alloc(0));
    for (const context of [undefined, null, new Uint8Array(0)]) {
      assert.deepEqual(authChallengeRequest({ opaqueId: "u", context, minStrength: "DEVICE_ACCESS" }), empty);
    }
    assert.deepEqual(authChallengeRequest({ opaqueId: "u", minStrength: "DEVICE_ACCESS" }), empty);
  });

  test("SDK-ERR-011: an absent text is the empty text, and a text of another type is refused", () => {
    assert.equal(checkText("opaqueId", undefined), "");
    assert.equal(checkText("opaqueId", "u"), "u");
    for (const other of [null, 42, {}, ["u"]]) {
      assert.throws(() => checkText("opaqueId", other), (err: Error) => err instanceof InvalidArgumentError && err.message === "opaqueId is not a string");
    }
    assert.deepEqual(inviteRequest({} as never), { opaqueId: "", ttlSeconds: 0, context: Buffer.alloc(0) });
    assert.equal(authChallengeRequest({ minStrength: "BIOMETRIC" } as never).opaqueId, "");
    assert.deepEqual(unbanRequest(undefined as never, { deviceId: "d" }), { opaqueId: "", deviceId: "d", permanentId: "" });
    assert.deepEqual(offlineAnswerRequest(undefined as never, undefined as never, { code: "01234567" }), {
      challengeId: "",
      deviceId: "",
      answer: { $case: "code", value: "01234567" },
    });
  });

  test("SDK-M-IssueAuthChallenge-002: a challenge's inputs are checked in order, and the first that fails is named", () => {
    const lone = "\ud800";
    const request: Record<string, unknown> = {
      opaqueId: lone,
      challengeId: lone,
      context: `Approval ${lone}`,
      ttlSeconds: -1,
      matchCode: 2 ** 32,
      locationConstraint: { latitude: 0, longitude: 0, radiusMeters: -1, enforcement: "STRICT" },
      minStrength: "STRONG",
      answerMode: "ONLINE",
    };
    // Each input that fails, in the order of the checks, and the value that then passes.
    const order: [string, string, unknown][] = [
      ["opaqueId", "opaqueId", "u"],
      ["challengeId", "challengeId", ""],
      ["context", "context", "Approval"],
      ["ttlSeconds", "ttlSeconds", 0],
      ["matchCode", "matchCode", 0],
      ["locationConstraint.radiusMeters", "locationConstraint", { latitude: 0, longitude: 0, radiusMeters: 50, enforcement: "STRICT" }],
      ["locationConstraint.enforcement", "locationConstraint", { latitude: 0, longitude: 0, radiusMeters: 50, enforcement: "REQUIRED" }],
      ["minStrength", "minStrength", "BIOMETRIC"],
      ["answerMode", "answerMode", "OFFLINE"],
    ];
    for (const [named, field, passes] of order) {
      assert.throws(
        () => authChallengeRequest(request as never),
        (err: Error) => err instanceof InvalidArgumentError && err.message.startsWith(`${named} `),
        named,
      );
      request[field] = passes;
    }
    assert.equal(authChallengeRequest(request as never).answerMode, 1);
  });

  test("SDK-VAL-T-UnbanDeviceRequest-001: an unban sends the phone's two IDs as given: one, both or neither", () => {
    assert.deepEqual(unbanRequest("u", { deviceId: "d" }), { opaqueId: "u", deviceId: "d", permanentId: "" });
    assert.deepEqual(unbanRequest("u", { permanentId: "p" }), { opaqueId: "u", deviceId: "", permanentId: "p" });
    assert.deepEqual(unbanRequest("u", { deviceId: "d", permanentId: "p" }), { opaqueId: "u", deviceId: "d", permanentId: "p" });
    for (const neither of [{}, { deviceId: "", permanentId: "" }, { deviceId: null, permanentId: null }]) {
      assert.deepEqual(unbanRequest("u", neither), { opaqueId: "u", deviceId: "", permanentId: "" });
    }
  });

  test("SDK-M-UnbanDevice-002: an unban checks the opaque ID, then the device ID, then the permanent ID", () => {
    const lone = "\udc00";
    const cases: [string, () => unknown][] = [
      ["opaqueId", () => unbanRequest(lone, { deviceId: lone, permanentId: lone })],
      ["opaqueId", () => unbanRequest(lone, null as never)],
      ["phone", () => unbanRequest("u", null as never)],
      ["phone.deviceId", () => unbanRequest("u", { deviceId: lone, permanentId: lone })],
      ["phone.permanentId", () => unbanRequest("u", { deviceId: "d", permanentId: lone })],
    ];
    for (const [named, call] of cases) {
      assert.throws(call, (err: Error) => err instanceof InvalidArgumentError && err.message.startsWith(`${named} `), named);
    }
  });

  test("SDK-062: an offline answer goes in its form's member, with the device ID as given", () => {
    assert.deepEqual(offlineAnswerRequest("c", "not a UUID", { code: "01234567" }), {
      challengeId: "c",
      deviceId: "not a UUID",
      answer: { $case: "code", value: "01234567" },
    });
    const text = `YOA:${"000".repeat(40)}`;
    assert.deepEqual(offlineAnswerRequest("c", "", { answerText: `${text}\r\n` }), {
      challengeId: "c",
      deviceId: "",
      answer: { $case: "counterQr", value: Buffer.from(text) },
    });
    assert.throws(() => offlineAnswerRequest("c", "d", { code: "1234567" }), MalformedOfflineAnswerError);
    assert.throws(() => offlineAnswerRequest("c", 7 as never, { code: "12345678" }), (err: Error) => {
      return err instanceof InvalidArgumentError && !(err instanceof MalformedOfflineAnswerError);
    });
  });

  test("SDK-M-SubmitOfflineAnswer-001: an empty code or answer text is a form not given", () => {
    const text = `YOA:${"000".repeat(40)}`;
    for (const code of ["", null, undefined]) {
      assert.deepEqual(offlineAnswerRequest("c", "d", { code, answerText: text } as never).answer, {
        $case: "counterQr",
        value: Buffer.from(text),
      });
    }
    for (const answerText of ["", null, undefined]) {
      assert.deepEqual(offlineAnswerRequest("c", "d", { code: "01234567", answerText } as never).answer, {
        $case: "code",
        value: "01234567",
      });
    }
    // Neither form is an empty code, which is refused.
    for (const neither of [{}, { code: "", answerText: "" }, { code: null, answerText: undefined }]) {
      assert.throws(() => offlineAnswerRequest("c", "d", neither as never), {
        name: "MalformedOfflineAnswerError",
        message: "the code is 0 characters, not 8 digits",
      });
    }
    // A line end alone is an answer text given: it is judged before its line ends are removed.
    assert.throws(() => offlineAnswerRequest("c", "d", { code: "01234567", answerText: "\r\n" } as never), {
      name: "MalformedOfflineAnswerError",
      message: "the answer gives a code and an answer text: exactly one is to be given",
    });
  });

  test("SDK-M-SubmitOfflineAnswer-002: an offline answer is checked in order: the IDs, the code's and the answer text's encodings, both forms", () => {
    const lone = "\ud800";
    const text = `YOA:${"000".repeat(40)}`;
    const cases: [string, () => unknown, RegExp, boolean][] = [
      ["challengeId", () => offlineAnswerRequest(lone, lone, { code: lone, answerText: lone } as never), /^challengeId /, false],
      ["deviceId", () => offlineAnswerRequest("c", lone, { code: lone, answerText: lone } as never), /^deviceId /, false],
      ["the code's encoding", () => offlineAnswerRequest("c", "d", { code: lone, answerText: lone } as never), /^the code holds /, true],
      [
        "the answer text's encoding",
        () => offlineAnswerRequest("c", "d", { code: "01234567", answerText: `${text}${lone}` } as never),
        /^the answer text holds /,
        true,
      ],
      ["both forms", () => offlineAnswerRequest("c", "d", { code: "x", answerText: "y" } as never), /^the answer gives a code and an answer text/, true],
      ["the answer text's form", () => offlineAnswerRequest("c", "d", { code: "", answerText: "y" } as never), /^the answer text does not begin/, true],
    ];
    for (const [what, call, message, malformed] of cases) {
      assert.throws(
        call,
        (err: Error) =>
          err instanceof InvalidArgumentError && (err instanceof MalformedOfflineAnswerError) === malformed && message.test(err.message),
        what,
      );
    }
  });

  test("SDK-M-SubmitOfflineAnswer-004: an answer text's length is counted in bytes, before its alphabet is checked", () => {
    const refused = (answerText: string, message: string) =>
      assert.throws(() => offlineAnswerRequest("c", "d", { answerText }), { name: "MalformedOfflineAnswerError", message });
    // 124 characters and 125 bytes: the length refuses it.
    refused(`YOA:${"0".repeat(119)}é`, "the answer text is 125 bytes, not 124");
    // 123 characters and 124 bytes: the alphabet refuses it, at the character's offset.
    refused(`YOA:${"0".repeat(118)}é`, "the answer text holds a character outside the Base45 alphabet at offset 122");
    // A character of 4 bytes and two UTF-16 code units at the start of the body.
    refused(`YOA:\u{1F600}${"0".repeat(116)}`, "the answer text holds a character outside the Base45 alphabet at offset 4");
    refused(`YOA:${"0".repeat(121)}`, "the answer text is 125 bytes, not 124");
  });
});

describe("secrets are not printed", () => {
  const invite = new EnrollmentInvite(Buffer.from("secret-invite-token"), Buffer.from("secret-qr-payload"), new Date(T));
  const recovery = new RecoveryInvite(Buffer.from("secret-recovery-token"), Buffer.from("secret-recovery-payload"), new Date(T), 2);
  const totp = new TOTPEnrollment("c2VjcmV0LXBuZw==", "otpauth://totp/x?secret=SECRETBASE32", "SECRETBASE32");

  test("SDK-072: util.inspect, and so console.log, prints each secret as its length", () => {
    assert.equal(
      inspect(invite),
      `EnrollmentInvite { inviteToken: <redacted 19 bytes>, qrPayload: <redacted 17 bytes>, expiresAt: 2030-01-01T00:00:00.000Z }`,
    );
    assert.equal(
      inspect(recovery),
      "RecoveryInvite { inviteToken: <redacted 21 bytes>, qrPayload: <redacted 23 bytes>, " +
        "expiresAt: 2030-01-01T00:00:00.000Z, revokedDeviceCount: 2 }",
    );
    assert.equal(
      inspect(totp),
      "TOTPEnrollment { qrCodePngBase64: <redacted 16 bytes>, totpUrl: <redacted 36 bytes>, secretBase32: <redacted 12 bytes> }",
    );
  });

  test("SDK-RED-002, SDK-RED-003: toString, and so String, a template literal and the %s of util.format, shows each secret as its length and every other field", () => {
    const want: [object, string][] = [
      [invite, "EnrollmentInvite{inviteToken: <redacted 19 bytes>, qrPayload: <redacted 17 bytes>, expiresAt: 2030-01-01T00:00:00Z}"],
      [
        recovery,
        "RecoveryInvite{inviteToken: <redacted 21 bytes>, qrPayload: <redacted 23 bytes>, " +
          "expiresAt: 2030-01-01T00:00:00Z, revokedDeviceCount: 2}",
      ],
      [totp, "TOTPEnrollment{qrCodePngBase64: <redacted 16 bytes>, totpUrl: <redacted 36 bytes>, secretBase32: <redacted 12 bytes>}"],
    ];
    for (const [value, text] of want) {
      assert.equal(value.toString(), text);
      assert.equal(String(value), text);
      assert.equal(`${value}`, text);
      assert.equal(format("%s", value), text);
      // An element of a list, whose text form calls each element's own.
      assert.equal(String([value, value]), `${text},${text}`);
    }
    // The time is written to the second, in UTC.
    const later = new EnrollmentInvite(Buffer.from("t"), Buffer.from("q"), new Date("2030-01-01T12:34:56.789+02:00"));
    assert.equal(String(later), "EnrollmentInvite{inviteToken: <redacted 1 bytes>, qrPayload: <redacted 1 bytes>, expiresAt: 2030-01-01T10:34:56Z}");
  });

  test("SDK-072: the properties hold the values, for the application to deliver, and JSON writes each secret as its length", () => {
    assert.equal(Buffer.from(invite.inviteToken).toString(), "secret-invite-token");
    assert.equal(Buffer.from(recovery.qrPayload).toString(), "secret-recovery-payload");
    assert.equal(totp.secretBase32, "SECRETBASE32");
    assert.equal(totp.totpUrl, "otpauth://totp/x?secret=SECRETBASE32");
    assert.equal(
      JSON.stringify(invite),
      '{"inviteToken":"<redacted 19 bytes>","qrPayload":"<redacted 17 bytes>","expiresAt":"2030-01-01T00:00:00.000Z"}',
    );
    assert.equal(
      JSON.stringify(recovery),
      '{"inviteToken":"<redacted 21 bytes>","qrPayload":"<redacted 23 bytes>",' +
        '"expiresAt":"2030-01-01T00:00:00.000Z","revokedDeviceCount":2}',
    );
    assert.equal(
      JSON.stringify(totp),
      '{"qrCodePngBase64":"<redacted 16 bytes>","totpUrl":"<redacted 36 bytes>","secretBase32":"<redacted 12 bytes>"}',
    );
    assert.equal(JSON.stringify({ invite }), `{"invite":${JSON.stringify(invite)}}`);
  });

  test("SDK-072: a copy or a Proxy of a value prints and writes each secret without its length, and does not throw", () => {
    // A copy as lodash's cloneDeep makes one: the prototype and the own
    // properties, without the private fields. A Proxy as Vue and MobX make
    // one: the getters and methods run with the Proxy as `this`.
    const copy = <T extends object>(value: T): T => Object.assign(Object.create(Object.getPrototypeOf(value)), value);
    const want = new Map<object, [string, string, string]>([
      [
        invite,
        [
          "EnrollmentInvite { inviteToken: <redacted>, qrPayload: <redacted>, expiresAt: 2030-01-01T00:00:00.000Z }",
          "EnrollmentInvite{inviteToken: <redacted>, qrPayload: <redacted>, expiresAt: 2030-01-01T00:00:00Z}",
          '{"inviteToken":"<redacted>","qrPayload":"<redacted>","expiresAt":"2030-01-01T00:00:00.000Z"}',
        ],
      ],
      [
        recovery,
        [
          "RecoveryInvite { inviteToken: <redacted>, qrPayload: <redacted>, " +
            "expiresAt: 2030-01-01T00:00:00.000Z, revokedDeviceCount: 2 }",
          "RecoveryInvite{inviteToken: <redacted>, qrPayload: <redacted>, expiresAt: 2030-01-01T00:00:00Z, revokedDeviceCount: 2}",
          '{"inviteToken":"<redacted>","qrPayload":"<redacted>","expiresAt":"2030-01-01T00:00:00.000Z","revokedDeviceCount":2}',
        ],
      ],
      [
        totp,
        [
          "TOTPEnrollment { qrCodePngBase64: <redacted>, totpUrl: <redacted>, secretBase32: <redacted> }",
          "TOTPEnrollment{qrCodePngBase64: <redacted>, totpUrl: <redacted>, secretBase32: <redacted>}",
          '{"qrCodePngBase64":"<redacted>","totpUrl":"<redacted>","secretBase32":"<redacted>"}',
        ],
      ],
    ]);
    for (const [value, [printed, text, written]] of want) {
      for (const other of [copy(value), new Proxy(value, {})]) {
        assert.equal(inspect(other), printed);
        // util.format's %s calls a toString that the value's class defines.
        assert.equal(String(other), text);
        assert.equal(format("%s", other), text);
        assert.equal(JSON.stringify(other), written);
      }
    }
    assert.throws(() => copy(invite).inviteToken, TypeError);
    assert.throws(() => new Proxy(totp, {}).secretBase32, TypeError);
  });

  test("SDK-072: an invite whose time is not a valid Date prints without throwing", () => {
    const bad = new EnrollmentInvite(Buffer.from("t"), Buffer.from("q"), new Date(Number.NaN));
    assert.equal(inspect(bad), "EnrollmentInvite { inviteToken: <redacted 1 bytes>, qrPayload: <redacted 1 bytes>, expiresAt: Invalid Date }");
    assert.equal(String(bad), "EnrollmentInvite{inviteToken: <redacted 1 bytes>, qrPayload: <redacted 1 bytes>, expiresAt: Invalid Date}");
    assert.equal(JSON.stringify(bad), '{"inviteToken":"<redacted 1 bytes>","qrPayload":"<redacted 1 bytes>","expiresAt":null}');
  });

  test("SDK-072: no rendering of the standard library shows a secret", () => {
    const secrets = ["secret-invite-token", "secret-qr-payload", "secret-recovery", "SECRETBASE32", "c2VjcmV0", "otpauth"];
    for (const value of [invite, recovery, totp]) {
      for (const out of [
        inspect(value),
        inspect(value, { depth: Infinity, showHidden: true, colors: true }),
        inspect([value]),
        inspect({ value }),
        format("%o", value),
        format("%O", value),
        format("%s", value),
        format(value),
        inspect(value, { customInspect: false }),
        inspect(value, { customInspect: false, showHidden: true }),
        inspect(value, { customInspect: false, getters: true }),
        inspect({ ...value }),
        inspect(structuredClone(value)),
        inspect(new Proxy(value, {})),
        inspect(Object.assign(Object.create(Object.getPrototypeOf(value)), value)),
        String(value),
        `${value}`,
        JSON.stringify(value),
      ]) {
        for (const secret of secrets) {
          assert.ok(!out.includes(secret), out);
        }
      }
    }
  });
});
