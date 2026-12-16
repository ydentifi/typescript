// The conversion of a caller's arguments into the API's requests. An
// argument the wire cannot carry, or of the wrong kind, is refused here with
// a local InvalidArgumentError, before anything is sent; what the server
// checks itself, such as a bound or the form of an ID, is sent as given. An
// absent text or context is sent empty.

import { InvalidArgumentError, MalformedOfflineAnswerError } from "./errors.js";
import type {
  IssueAuthChallengeRequest as WireAuthChallengeRequest,
  IssueEnrollmentInviteRequest as WireInviteRequest,
  SubmitOfflineAnswerRequest as WireOfflineAnswerRequest,
  UnbanDeviceRequest as WireUnbanRequest,
} from "./proto/protos/identity/identity_service.js";
import {
  type BannedPhone,
  type InviteRequest,
  type IssueAuthChallengeRequest,
  type OfflineAnswer,
  type WireEnum,
  answerModeNames,
  authStrengthNames,
  locationEnforcementNames,
} from "./types.js";

/** The largest value of a `uint32` field. */
const MAX_UINT32 = 0xffff_ffff;

/**
 * Refuses a string argument that is not a string, or that has no UTF-8
 * encoding. An absent one, `undefined`, is the empty string.
 */
export function checkText(name: string, value: unknown): string {
  if (value === undefined) {
    return "";
  }
  if (typeof value !== "string") {
    throw new InvalidArgumentError(`${name} is not a string`);
  }
  if (!value.isWellFormed()) {
    throw new InvalidArgumentError(`${name} holds text that has no UTF-8 encoding`);
  }
  return value;
}

/** An optional string argument: absent, `undefined` or `null` is the empty string. */
export function optionalText(name: string, value: unknown): string {
  return value === undefined || value === null ? "" : checkText(name, value);
}

/** Refuses a number that a `uint32` field cannot carry: anything but a whole number from 0 to 2^32 - 1. */
export function uint32(name: string, value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > MAX_UINT32) {
    throw new InvalidArgumentError(`${name} is not a whole number from 0 to ${MAX_UINT32}`);
  }
  return value;
}

/** An optional `uint32` argument: absent, `undefined` or `null` is 0, the server's default. */
function optionalUint32(name: string, value: unknown): number {
  return value === undefined || value === null ? 0 : uint32(name, value);
}

/** Refuses an argument that is not a boolean. */
export function checkBoolean(name: string, value: unknown): boolean {
  if (typeof value !== "boolean") {
    throw new InvalidArgumentError(`${name} is not a boolean`);
  }
  return value;
}

/** The wire value of an enum argument: a name of the enum, or `UNKNOWN_<n>`. */
export function enumValue(name: string, names: WireEnum<string>, value: unknown): number {
  const wire = names.value(value);
  if (wire === undefined) {
    throw new InvalidArgumentError(`${name} is not a name of its enum, or UNKNOWN_<n> for a 32-bit n`);
  }
  return wire;
}

/** An object argument; anything else is refused. */
function checkObject(name: string, value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null) {
    throw new InvalidArgumentError(`${name} is not an object`);
  }
  return value as Record<string, unknown>;
}

/**
 * The bytes of a context given as bytes, which are copied, or as text, which
 * is sent in UTF-8. Absent, `undefined` or `null` is no bytes.
 */
function contextBytes(name: string, value: unknown): Buffer {
  if (value === undefined || value === null) {
    return Buffer.alloc(0);
  }
  if (value instanceof Uint8Array) {
    return Buffer.from(value);
  }
  if (typeof value === "string") {
    return Buffer.from(checkText(name, value), "utf8");
  }
  throw new InvalidArgumentError(`${name} is not a string or a Uint8Array`);
}

/** The request of an enrolment or a recovery invite, which share their fields. */
export function inviteRequest(request: InviteRequest): WireInviteRequest {
  const r = checkObject("the request", request);
  return {
    opaqueId: checkText("opaqueId", r["opaqueId"]),
    ttlSeconds: optionalUint32("ttlSeconds", r["ttlSeconds"]),
    context: contextBytes("context", r["context"]),
  };
}

/**
 * The request of `issueAuthChallenge`. Its inputs are checked in this order:
 * the opaque ID, the challenge ID, the context, the TTL, the match code, the
 * geofence with its radius and then its enforcement, the minimum strength,
 * and the answer mode. The first that fails is refused.
 */
export function authChallengeRequest(request: IssueAuthChallengeRequest): WireAuthChallengeRequest {
  const r = checkObject("the request", request);
  const opaqueId = checkText("opaqueId", r["opaqueId"]);
  const challengeId = optionalText("challengeId", r["challengeId"]);
  const context = contextBytes("context", r["context"]);
  const ttlSeconds = optionalUint32("ttlSeconds", r["ttlSeconds"]);
  const matchCode = optionalUint32("matchCode", r["matchCode"]);
  const locationConstraint = geofence(r["locationConstraint"]);
  const minStrength = enumValue("minStrength", authStrengthNames, r["minStrength"]);
  const answerMode =
    r["answerMode"] === undefined || r["answerMode"] === null ? 0 : enumValue("answerMode", answerModeNames, r["answerMode"]);
  return { opaqueId, ttlSeconds, context, locationConstraint, minStrength, matchCode, challengeId, answerMode };
}

/** The geofence of a challenge's request: absent, `undefined` or `null` is none, and leaves the field unset. */
function geofence(value: unknown): WireAuthChallengeRequest["locationConstraint"] {
  if (value === undefined || value === null) {
    return undefined;
  }
  const c = checkObject("locationConstraint", value);
  return {
    latitude: number("locationConstraint.latitude", c["latitude"]),
    longitude: number("locationConstraint.longitude", c["longitude"]),
    radiusM: uint32("locationConstraint.radiusMeters", c["radiusMeters"]),
    enforcement: enumValue("locationConstraint.enforcement", locationEnforcementNames, c["enforcement"]),
  };
}

/** Refuses an argument that is not a number; its bounds are the server's to check. */
function number(name: string, value: unknown): number {
  if (typeof value !== "number") {
    throw new InvalidArgumentError(`${name} is not a number`);
  }
  return value;
}

/**
 * The request of `unbanDevice`. The opaque ID, the phone's device ID and its
 * permanent ID are checked in that order, and sent as given: both IDs, one
 * or neither. The server refuses both and neither.
 */
export function unbanRequest(opaqueId: string, phone: BannedPhone): WireUnbanRequest {
  const id = checkText("opaqueId", opaqueId);
  const p = checkObject("phone", phone);
  return {
    opaqueId: id,
    deviceId: optionalText("phone.deviceId", p["deviceId"]),
    permanentId: optionalText("phone.permanentId", p["permanentId"]),
  };
}

/** The length of a code: ASCII digits only. */
const CODE_DIGITS = 8;

/** The start of the text of an answer symbol. */
const ANSWER_PREFIX = "YOA:";

/** The length in bytes of the text of an answer symbol: the prefix and the Base45 encoding of 80 bytes. */
const ANSWER_LENGTH = ANSWER_PREFIX.length + 120;

/** The alphabet of RFC 9285, section 4, in the order of its values. */
const BASE45 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";

/**
 * The request of `submitOfflineAnswer`. The challenge ID and the device ID
 * are checked first, with an InvalidArgumentError, and the device ID is sent
 * as given. The answer's form is checked next, in this order, with a
 * MalformedOfflineAnswerError: a code, and then an answer text, with no
 * UTF-8 encoding; an answer that gives both forms; an answer text that does
 * not begin `YOA:`, is not 124 bytes, holds a character outside the Base45
 * alphabet or does not decode to 80 bytes; and otherwise a code that is not
 * 8 ASCII digits, which an answer that gives neither form is. An empty code
 * or answer text is a form not given.
 */
export function offlineAnswerRequest(challengeId: string, deviceId: string, answer: OfflineAnswer): WireOfflineAnswerRequest {
  const request = {
    challengeId: checkText("challengeId", challengeId),
    deviceId: checkText("deviceId", deviceId),
  };
  if (typeof answer !== "object" || answer === null) {
    throw new MalformedOfflineAnswerError("the answer is not an object");
  }
  const code = answerString("the code", answer.code);
  const text = answerString("the answer text", answer.answerText);
  if (code !== "" && text !== "") {
    throw new MalformedOfflineAnswerError("the answer gives a code and an answer text: exactly one is to be given");
  }
  if (text !== "") {
    return { ...request, answer: { $case: "counterQr", value: Buffer.from(checkAnswerText(text), "utf8") } };
  }
  return { ...request, answer: { $case: "code", value: checkCode(code) } };
}

/** Returns a code of the right form, and refuses any other. */
function checkCode(c: string): string {
  if (c.length !== CODE_DIGITS) {
    throw new MalformedOfflineAnswerError(`the code is ${c.length} characters, not ${CODE_DIGITS} digits`);
  }
  const bad = c.search(/[^0-9]/);
  if (bad >= 0) {
    throw new MalformedOfflineAnswerError(`the code holds a character that is not an ASCII digit at offset ${bad}`);
  }
  return c;
}

/**
 * Returns the text of an answer symbol as it is sent, without the carriage
 * returns and line feeds at its end, and refuses a text of the wrong form.
 */
function checkAnswerText(answerText: string): string {
  const text = withoutLineEnds(answerText);
  if (!text.startsWith(ANSWER_PREFIX)) {
    throw new MalformedOfflineAnswerError(`the answer text does not begin "${ANSWER_PREFIX}"`);
  }
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes !== ANSWER_LENGTH) {
    throw new MalformedOfflineAnswerError(`the answer text is ${bytes} bytes, not ${ANSWER_LENGTH}`);
  }
  // The body is 120 bytes: of ASCII, 40 groups of three characters, with
  // nothing left over. A body that holds a character outside ASCII is
  // shorter, and is refused at that character; a place past the end of the
  // text holds no character, and is refused as one outside the alphabet.
  for (let offset = ANSWER_PREFIX.length; offset < text.length; offset += 3) {
    let value = 0;
    for (const [j, weight] of [1, 45, 45 * 45].entries()) {
      const character = text[offset + j];
      const digit = character === undefined ? -1 : BASE45.indexOf(character);
      if (digit < 0) {
        throw new MalformedOfflineAnswerError(
          `the answer text holds a character outside the Base45 alphabet at offset ${offset + j}`,
        );
      }
      value += digit * weight;
    }
    if (value > 0xffff) {
      throw new MalformedOfflineAnswerError(`the answer text is not Base45 at offset ${offset}`);
    }
  }
  return text;
}

/**
 * A text without the carriage returns and line feeds at its end, found by a
 * loop from the end: its time is linear in the length of the text, which
 * comes from the terminal and is not yet bounded.
 */
function withoutLineEnds(text: string): string {
  let end = text.length;
  while (end > 0 && (text[end - 1] === "\r" || text[end - 1] === "\n")) {
    end--;
  }
  return text.slice(0, end);
}

/**
 * A form of an answer. Absent, `undefined` or `null`, it is the empty
 * string, a form not given. One that is not a string, or that has no UTF-8
 * encoding, is refused.
 */
function answerString(what: string, value: unknown): string {
  if (value === undefined || value === null) {
    return "";
  }
  if (typeof value !== "string") {
    throw new MalformedOfflineAnswerError(`${what} is not a string`);
  }
  if (!value.isWellFormed()) {
    throw new MalformedOfflineAnswerError(`${what} holds text that has no UTF-8 encoding`);
  }
  return value;
}
