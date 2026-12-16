// The conversion of the API's answers into the client's values.

import { MalformedResponseError } from "./errors.js";
import type {
  ActiveChallengeSummary,
  AwaitChallengeFrame,
  BulkCreateUsersFrame,
  DeviceSummary,
  ExportUsersResponse,
  GetUserResponse,
  IssueAuthChallengeResponse,
  IssueEnrollmentInviteResponse,
  IssueRecoveryInviteResponse,
  IssueUserTotpEnrollmentResponse,
} from "./proto/protos/identity/identity_service.js";
import {
  type ActiveChallenge,
  AnswerMode,
  type Challenge,
  type ChallengeResult,
  type Device,
  EnrollmentInvite,
  RecoveryInvite,
  TOTPEnrollment,
  type User,
  answerModeNames,
  authStrengthNames,
  challengeExpressionNames,
  challengeStatusNames,
  declineReasonNames,
  devicePlatformNames,
  deviceStatusNames,
  locationAccuracyNames,
  locationBucketNames,
  locationEnforcementNames,
  userStatusNames,
  verificationFailureNames,
} from "./types.js";

export function toUser(response: GetUserResponse): User {
  return {
    opaqueId: response.opaqueId,
    status: userStatusNames.name(response.status),
    createdAt: requiredTime("created_at", response.createdAt),
    lastAuthenticatedAt: optionalTime("last_authenticated_at", response.lastAuthenticatedAt),
    lastActivityAt: optionalTime("last_activity_at", response.lastActivityAt),
    totpLocked: response.totpLocked,
  };
}

/** The opaque IDs of a frame of a bulk create; the summary frame that ends the stream carries none. */
export function bulkFrameIds(frame: BulkCreateUsersFrame): string[] {
  return frame.frame?.$case === "chunk" ? frame.frame.value.opaqueIds : [];
}

/**
 * The users of a page of an export, one at a time: those before one that
 * cannot be read, and then that one's error.
 */
export function* exportPageUsers(page: ExportUsersResponse): Generator<User, void, undefined> {
  for (const user of page.users) {
    yield toUser(user);
  }
}

export function toDevice(d: DeviceSummary): Device {
  return {
    deviceId: d.deviceId,
    permanentId: d.permanentId,
    platform: devicePlatformNames.name(d.platform),
    status: deviceStatusNames.name(d.status),
    createdAt: requiredTime("created_at", d.createdAt),
    lastAuthenticatedAt: optionalTime("last_authenticated_at", d.lastAuthenticatedAt),
    name: d.name,
    model: d.deviceModel,
  };
}

/**
 * Converts the answer to a request of the answer mode asked, given as its
 * wire value. An answer of another mode, by its value on the wire, is
 * refused as malformed; so are an answer of answer mode `OFFLINE` with no
 * target and a target whose symbol is not the text of a request symbol.
 */
export function toChallenge(r: IssueAuthChallengeResponse, asked: number): Challenge {
  const mode = answerModeNames.name(r.answerMode);
  if (r.answerMode !== asked) {
    throw new MalformedResponseError(
      `answer_mode: the server issued a challenge of answer mode ${mode} for a request of answer mode ${answerModeNames.name(asked)}`,
    );
  }
  const expiresAt = requiredTime("expires_at", r.expiresAt);
  if (mode === AnswerMode.OFFLINE && r.offlineTargets.length === 0) {
    throw new MalformedResponseError("offline_targets: the server issued a challenge of answer mode OFFLINE with no target");
  }
  const bad = r.offlineTargets.findIndex((t) => !REQUEST_TEXT.test(t.qrEncoded));
  if (bad >= 0) {
    throw new MalformedResponseError(`offline_targets.${bad}.qr_encoded: not "YOC:" followed by Base45 characters`);
  }
  return {
    challengeId: r.challengeId,
    expiresAt,
    answerMode: mode,
    offlineTargets: r.offlineTargets.map((t) => ({
      deviceId: t.device?.deviceId ?? "",
      name: t.device?.name ?? "",
      model: t.device?.deviceModel ?? "",
      platform: devicePlatformNames.name(t.device?.platform ?? 0),
      qrEncoded: t.qrEncoded,
    })),
  };
}

/**
 * The text of a request symbol: `YOC:` and one or more characters of the
 * alphabet of RFC 9285, section 4.
 */
const REQUEST_TEXT = /^YOC:[0-9A-Z $%*+\-./:]+$/;

export function toChallengeResult(f: AwaitChallengeFrame): ChallengeResult {
  return {
    status: challengeStatusNames.name(f.status),
    expression: challengeExpressionNames.name(f.expression),
    signature: owned(f.signature),
    declineReason: declineReasonNames.name(f.declineReason),
    verificationFailure: verificationFailureNames.name(f.verificationFailure),
    locationResult:
      f.locationResult === undefined
        ? undefined
        : {
            bucket: locationBucketNames.name(f.locationResult.bucket),
            accuracy: locationAccuracyNames.name(f.locationResult.accuracy),
          },
    emittedAt: requiredTime("emitted_at", f.emittedAt),
    authStrength: authStrengthNames.name(f.authStrength),
  };
}

export function toActiveChallenge(s: ActiveChallengeSummary): ActiveChallenge {
  const c = s.locationConstraint;
  return {
    challengeId: s.challengeId,
    status: challengeStatusNames.name(s.status),
    context: owned(s.context),
    locationConstraint:
      c === undefined
        ? undefined
        : {
            latitude: c.latitude,
            longitude: c.longitude,
            radiusMeters: c.radiusM,
            enforcement: locationEnforcementNames.name(c.enforcement),
          },
    issuedAt: requiredTime("issued_at", s.issuedAt),
    expiresAt: requiredTime("expires_at", s.expiresAt),
    deliveredAt: optionalTime("delivered_at", s.deliveredAt),
  };
}

export function toEnrollmentInvite(r: IssueEnrollmentInviteResponse): EnrollmentInvite {
  return new EnrollmentInvite(owned(r.inviteToken), owned(r.qrPayload), requiredTime("expires_at", r.expiresAt));
}

export function toRecoveryInvite(r: IssueRecoveryInviteResponse): RecoveryInvite {
  return new RecoveryInvite(
    owned(r.inviteToken),
    owned(r.qrPayload),
    requiredTime("expires_at", r.expiresAt),
    r.revokedDeviceCount,
  );
}

export function toTotpEnrollment(r: IssueUserTotpEnrollmentResponse): TOTPEnrollment {
  return new TOTPEnrollment(r.qrCodePngBase64, r.totpUrl, r.secretBase32);
}

/**
 * A copy of bytes of an answer in a buffer of their own. The bindings' bytes
 * share a buffer with other data, such as grpc-js's receive buffer or
 * Node.js's pool of small buffers, which `.buffer` would expose, other
 * answers' secrets among them.
 */
function owned(bytes: Uint8Array): Uint8Array {
  return new Uint8Array(bytes);
}

/** Parses an RFC 3339 time that the server always sends; an empty one is malformed. */
export function requiredTime(field: string, text: string): Date {
  if (text === "") {
    throw new MalformedResponseError(`${field} is empty`);
  }
  return parseTime(field, text);
}

/** Parses an RFC 3339 time that the server may leave empty, which is `undefined`. */
export function optionalTime(field: string, text: string): Date | undefined {
  return text === "" ? undefined : parseTime(field, text);
}

/** The most characters of a refused time that its error shows. */
const SHOWN_TIME_LENGTH = 64;

/**
 * An RFC 3339 time in the form the server writes: a `T` between the date and
 * the time, seconds, an optional fraction of any length, and `Z` or a numeric
 * offset with a colon. The lenient forms of ISO 8601 that Date.parse takes
 * are refused. The pattern reads a text in a time linear in its length.
 */
const RFC3339 = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(?:Z|([+-])(\d{2}):(\d{2}))$/;

/**
 * Parses an RFC 3339 time. A Date holds milliseconds, so digits of the
 * fraction past the third are dropped.
 */
function parseTime(field: string, text: string): Date {
  const malformed = () =>
    new MalformedResponseError(`${field}: ${JSON.stringify(text.slice(0, SHOWN_TIME_LENGTH))} is not an RFC 3339 time`);
  const m = RFC3339.exec(text);
  if (m === null) {
    throw malformed();
  }
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6]);
  const offsetHours = Number(m[9] ?? 0);
  const offsetMinutes = Number(m[10] ?? 0);
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth(year, month) ||
    hour > 23 ||
    minute > 59 ||
    second > 59 ||
    offsetHours > 23 ||
    offsetMinutes > 59
  ) {
    throw malformed();
  }
  const millisecond = Number((m[7] ?? "").padEnd(3, "0").slice(0, 3));
  const date = new Date(0);
  // setUTCFullYear, unlike Date.UTC, reads a year below 100 as itself.
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, millisecond);
  const offset = (offsetHours * 60 + offsetMinutes) * 60_000;
  return new Date(m[8] === "-" ? date.getTime() + offset : date.getTime() - offset);
}

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** The days of a month from 1 to 12. */
function daysInMonth(year: number, month: number): number {
  return month === 2 && isLeapYear(year) ? 29 : (DAYS_IN_MONTH[month - 1] ?? 0);
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}
