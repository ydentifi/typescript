// The values the client returns and takes, and the enums they carry.
//
// Each enum is an object of names and a type of the same name. A value is
// the name the other Ydentifi SDKs print for it; a number that this SDK does
// not know, as a newer server may send, is `UNKNOWN_<n>`.

import { inspect } from "node:util";

/** The name of an enum value that this SDK does not know. */
export type UnknownValue = `UNKNOWN_${number}`;

/** The state of a user. */
export const UserStatus = {
  /** The wire zero. `updateUserStatus` refuses it. */
  UNSPECIFIED: "UNSPECIFIED",
  /** A user who may sign in. */
  ACTIVE: "ACTIVE",
  /** A user the server refuses challenges, TOTP checks and invites (reason `USER_LOCKED`). */
  LOCKED: "LOCKED",
} as const;

/** The state of a user: a name of {@link UserStatus}, or `UNKNOWN_<n>`. */
export type UserStatus = (typeof UserStatus)[keyof typeof UserStatus] | UnknownValue;

/** The mobile operating system of an enrolled device. */
export const DevicePlatform = {
  UNSPECIFIED: "UNSPECIFIED",
  IOS: "IOS",
  ANDROID: "ANDROID",
} as const;

/** The operating system of a device: a name of {@link DevicePlatform}, or `UNKNOWN_<n>`. */
export type DevicePlatform = (typeof DevicePlatform)[keyof typeof DevicePlatform] | UnknownValue;

/** The state of an enrolled device. */
export const DeviceStatus = {
  UNSPECIFIED: "UNSPECIFIED",
  /** A device that can sign in and approve. */
  ACTIVE: "ACTIVE",
  /** A device revoked or replaced; the phone enrols again to be used. */
  INACTIVE: "INACTIVE",
  /** A device whose phone `banDevice` banned. */
  BANNED: "BANNED",
} as const;

/** The state of a device: a name of {@link DeviceStatus}, or `UNKNOWN_<n>`. */
export type DeviceStatus = (typeof DeviceStatus)[keyof typeof DeviceStatus] | UnknownValue;

/**
 * The state of a challenge. Only `APPROVED` authorises access: a call that
 * succeeds may still return a refusal, such as `REJECTED` for a wrong offline
 * answer.
 */
export const ChallengeStatus = {
  UNSPECIFIED: "UNSPECIFIED",
  /** Issued and not yet delivered to a phone. */
  PENDING: "PENDING",
  /** Received by a phone and not yet answered. */
  DELIVERED: "DELIVERED",
  /** The authentication passed every check; the only status that authorises access. Terminal. */
  APPROVED: "APPROVED",
  /** The user declined; the result's `declineReason` is the reason chosen. Terminal. */
  DENIED: "DENIED",
  /** The challenge expired unanswered. Terminal. */
  EXPIRED: "EXPIRED",
  /** The wait was replaced, as by another wait on the same challenge. Terminal for the stream it ends. */
  SUPERSEDED: "SUPERSEDED",
  /** The user dismissed the challenge without approving or declining it. Terminal. */
  DISMISSED: "DISMISSED",
  /**
   * The user approved and a check refused the approval, such as a required
   * location or the match code; or the answer submitted to a challenge of
   * answer mode `OFFLINE` was not accepted. The result's
   * `verificationFailure` names the check. It is not a decline. Terminal.
   */
  REJECTED: "REJECTED",
} as const;

/** The state of a challenge: a name of {@link ChallengeStatus}, or `UNKNOWN_<n>`. */
export type ChallengeStatus = (typeof ChallengeStatus)[keyof typeof ChallengeStatus] | UnknownValue;

/**
 * The user's response to a challenge, apart from whether it passed
 * verification: an approval that a check refused has the status `REJECTED`
 * and the expression `APPROVED`; a wrong offline answer has the status
 * `REJECTED` and the expression `UNSPECIFIED`.
 */
export const ChallengeExpression = {
  /** No response, as on a pending or expired challenge, or on a wrong offline answer. */
  UNSPECIFIED: "UNSPECIFIED",
  APPROVED: "APPROVED",
  DECLINED: "DECLINED",
  /** The user dismissed the challenge without approving or declining it. */
  DISMISSED: "DISMISSED",
} as const;

/** The user's response: a name of {@link ChallengeExpression}, or `UNKNOWN_<n>`. */
export type ChallengeExpression = (typeof ChallengeExpression)[keyof typeof ChallengeExpression] | UnknownValue;

/** The reason the user chose when declining a challenge. */
export const DeclineReason = {
  UNSPECIFIED: "UNSPECIFIED",
  /** The user did not start the request; it may indicate fraud. */
  NOT_ME: "NOT_ME",
  /** A suspicion without a specific claim. */
  SECURITY_CONCERN: "SECURITY_CONCERN",
  /** Unexpected details, such as a wrong amount or payee. */
  WRONG_DETAILS: "WRONG_DETAILS",
  /** A cancellation or an accidental touch; it does not itself indicate fraud. */
  CANCELLED: "CANCELLED",
} as const;

/** The reason of a decline: a name of {@link DeclineReason}, or `UNKNOWN_<n>`. */
export type DeclineReason = (typeof DeclineReason)[keyof typeof DeclineReason] | UnknownValue;

/** The check that refused an approval, set on a `REJECTED` result only. */
export const VerificationFailure = {
  UNSPECIFIED: "UNSPECIFIED",
  /** A required location was not met, including when the phone reported none. */
  LOCATION_MISMATCH: "LOCATION_MISMATCH",
  /** The number the user chose differs from the challenge's: the approval may belong to another session. */
  WRONG_MATCH_CODE: "WRONG_MATCH_CODE",
  /**
   * The answer submitted to a challenge of answer mode `OFFLINE` was not
   * accepted: a code that is not the code, an answer symbol that does not
   * decode or whose signature does not verify, or a device that is not a
   * target of the challenge or is not active.
   */
  WRONG_OFFLINE_ANSWER: "WRONG_OFFLINE_ANSWER",
} as const;

/** The check that refused an approval: a name of {@link VerificationFailure}, or `UNKNOWN_<n>`. */
export type VerificationFailure = (typeof VerificationFailure)[keyof typeof VerificationFailure] | UnknownValue;

/** How the user answers a challenge, chosen at issuance. */
export const AnswerMode = {
  /** The online ceremony: the challenge reaches the user's phones, and a phone answers it with a signed response. */
  UNSPECIFIED: "UNSPECIFIED",
  /**
   * The offline ceremony, in which the phone needs no network connection.
   * The answer returns to the terminal as a code or an answer symbol, and is
   * submitted with `submitOfflineAnswer`.
   */
  OFFLINE: "OFFLINE",
} as const;

/** How the user answers: a name of {@link AnswerMode}, or `UNKNOWN_<n>`. */
export type AnswerMode = (typeof AnswerMode)[keyof typeof AnswerMode] | UnknownValue;

/** A class of the phone's check of its user: the minimum a challenge asks for, and the class a phone reports reaching. */
export const AuthStrength = {
  /** The wire zero; a challenge is refused without a minimum. */
  UNSPECIFIED: "UNSPECIFIED",
  /** The phone unlocked, by biometrics or passcode. */
  DEVICE_ACCESS: "DEVICE_ACCESS",
  /** Biometrics without the passcode fallback, the highest strength. */
  BIOMETRIC: "BIOMETRIC",
} as const;

/** A strength: a name of {@link AuthStrength}, or `UNKNOWN_<n>`. */
export type AuthStrength = (typeof AuthStrength)[keyof typeof AuthStrength] | UnknownValue;

/** Where the phone was, relative to a challenge's location radius. A result carries no coordinates. */
export const LocationBucket = {
  UNSPECIFIED: "UNSPECIFIED",
  WITHIN_RADIUS: "WITHIN_RADIUS",
  /** Outside the radius, and near it. */
  NEAR: "NEAR",
  /** Far outside the radius. */
  FAR: "FAR",
  /** The phone could not find its location. */
  UNAVAILABLE: "UNAVAILABLE",
  /** The user refused the phone access to its location. */
  DENIED_BY_USER: "DENIED_BY_USER",
} as const;

/** Where the phone was: a name of {@link LocationBucket}, or `UNKNOWN_<n>`. */
export type LocationBucket = (typeof LocationBucket)[keyof typeof LocationBucket] | UnknownValue;

/** How precise the phone's location fix was. */
export const LocationAccuracy = {
  UNSPECIFIED: "UNSPECIFIED",
  HIGH: "HIGH",
  MEDIUM: "MEDIUM",
  LOW: "LOW",
} as const;

/** How precise a fix was: a name of {@link LocationAccuracy}, or `UNKNOWN_<n>`. */
export type LocationAccuracy = (typeof LocationAccuracy)[keyof typeof LocationAccuracy] | UnknownValue;

/** Whether a location outside a challenge's radius refuses an approval. */
export const LocationEnforcement = {
  /** The wire zero; the server refuses it. */
  UNSPECIFIED: "UNSPECIFIED",
  /** The phone reports where it was, and the approval stands. */
  ADVISORY: "ADVISORY",
  /** An approval from outside the radius becomes `REJECTED` with `LOCATION_MISMATCH`. */
  REQUIRED: "REQUIRED",
} as const;

/** Whether a geofence refuses: a name of {@link LocationEnforcement}, or `UNKNOWN_<n>`. */
export type LocationEnforcement = (typeof LocationEnforcement)[keyof typeof LocationEnforcement] | UnknownValue;

/**
 * The server's reason for refusing a call, carried by
 * {@link YdentifiError.reason}. `UNSPECIFIED` means that the answer carried
 * no reason.
 */
export const ErrorReason = {
  UNSPECIFIED: "UNSPECIFIED",
  USER_NOT_FOUND: "USER_NOT_FOUND",
  USER_ALREADY_EXISTS: "USER_ALREADY_EXISTS",
  USER_LOCKED: "USER_LOCKED",
  MAX_USERS_REACHED: "MAX_USERS_REACHED",
  DEVICE_NOT_FOUND: "DEVICE_NOT_FOUND",
  MAX_DEVICES_REACHED: "MAX_DEVICES_REACHED",
  DEVICE_BANNED: "DEVICE_BANNED",
  CHALLENGE_NOT_FOUND: "CHALLENGE_NOT_FOUND",
  CHALLENGE_ALREADY_TERMINAL: "CHALLENGE_ALREADY_TERMINAL",
  NO_ACTIVE_DEVICE_FOR_USER: "NO_ACTIVE_DEVICE_FOR_USER",
  CHALLENGE_ALREADY_EXISTS: "CHALLENGE_ALREADY_EXISTS",
  MIN_STRENGTH_REQUIRED: "MIN_STRENGTH_REQUIRED",
  DEVICE_INCAPABLE: "DEVICE_INCAPABLE",
  AUTH_STRENGTH_REQUIRED: "AUTH_STRENGTH_REQUIRED",
  AUTH_STRENGTH_INSUFFICIENT: "AUTH_STRENGTH_INSUFFICIENT",
  CHALLENGE_TOO_SOON: "CHALLENGE_TOO_SOON",
  ANSWER_MODE_MISMATCH: "ANSWER_MODE_MISMATCH",
  NO_OFFLINE_DEVICE_FOR_USER: "NO_OFFLINE_DEVICE_FOR_USER",
  TOTP_NOT_ENROLLED: "TOTP_NOT_ENROLLED",
  TOTP_SECRET_KEY_UNAVAILABLE: "TOTP_SECRET_KEY_UNAVAILABLE",
  TOTP_LOCKED: "TOTP_LOCKED",
  ENROLLMENT_INVITE_EXPIRED: "ENROLLMENT_INVITE_EXPIRED",
  ENROLLMENT_INVITE_ALREADY_EXISTS: "ENROLLMENT_INVITE_ALREADY_EXISTS",
  RECOVERY_INVITE_ALREADY_EXISTS: "RECOVERY_INVITE_ALREADY_EXISTS",
  LICENSE_USER_CAP_REACHED: "LICENSE_USER_CAP_REACHED",
  LICENSE_EXPIRED: "LICENSE_EXPIRED",
  LICENSE_VIOLATED: "LICENSE_VIOLATED",
  RATE_LIMIT_EXCEEDED: "RATE_LIMIT_EXCEEDED",
  MTLS_CERT_REFUSED: "MTLS_CERT_REFUSED",
  MTLS_CERT_EXPIRED: "MTLS_CERT_EXPIRED",
  PERMISSION_DENIED: "PERMISSION_DENIED",
  INVALID_ARGUMENT: "INVALID_ARGUMENT",
  NOT_IMPLEMENTED: "NOT_IMPLEMENTED",
  SERVER_INTERNAL: "SERVER_INTERNAL",
  SERVER_UNAVAILABLE: "SERVER_UNAVAILABLE",
  SERVER_TIMEOUT: "SERVER_TIMEOUT",
  APP_VERSION_TOO_OLD: "APP_VERSION_TOO_OLD",
} as const;

/** The server's reason: a name of {@link ErrorReason}, or `UNKNOWN_<n>`. */
export type ErrorReason = (typeof ErrorReason)[keyof typeof ErrorReason] | UnknownValue;

/**
 * Reports whether a challenge status ends a wait: `APPROVED`, `DENIED`,
 * `REJECTED`, `EXPIRED` and `DISMISSED`, which end the challenge, and
 * `SUPERSEDED`, which ends the wait while the challenge stays open. The
 * server ends a wait's stream after its first terminal frame.
 */
export function isTerminal(status: ChallengeStatus): boolean {
  return TERMINAL_STATUSES.has(status);
}

const TERMINAL_STATUSES: ReadonlySet<ChallengeStatus> = new Set([
  ChallengeStatus.APPROVED,
  ChallengeStatus.DENIED,
  ChallengeStatus.REJECTED,
  ChallengeStatus.EXPIRED,
  ChallengeStatus.SUPERSEDED,
  ChallengeStatus.DISMISSED,
]);

/** A user of the calling relying party. */
export interface User {
  /** The user's opaque ID: 64 lowercase hexadecimal characters. */
  readonly opaqueId: string;
  readonly status: UserStatus;
  /** When the user was created. */
  readonly createdAt: Date;
  /** The UTC day, at midnight, of the user's last authentication, or `undefined` if never. */
  readonly lastAuthenticatedAt: Date | undefined;
  /** The UTC day, at midnight, of the user's last activity, or `undefined` if never. */
  readonly lastActivityAt: Date | undefined;
  /** Whether 100 consecutive incorrect TOTP codes have locked the user's TOTP verification. */
  readonly totpLocked: boolean;
}

/** An enrolled phone of a user, as the relying party sees it. */
export interface Device {
  /** The enrolment's ID, a UUID, which `revokeDevice`, `banDevice` and `unbanDevice` take. */
  readonly deviceId: string;
  /**
   * The phone's ID for the user, the target of a ban for the user. It
   * differs for every user, relying party and deployment, so relying parties
   * that compare their lists cannot link one handset's users by it.
   */
  readonly permanentId: string;
  readonly platform: DevicePlatform;
  readonly status: DeviceStatus;
  /** When the device was enrolled. */
  readonly createdAt: Date;
  /** The UTC day, at midnight, of the device's last authentication, or `undefined` if never. */
  readonly lastAuthenticatedAt: Date | undefined;
  /** The device's display name, or empty. */
  readonly name: string;
  /**
   * The hardware model the phone declared at enrolment, such as
   * `iPhone17,4`, or empty. It is not verified. Neither `name` nor `model` is
   * checked: each is shown as untrusted text, escaped for the page or screen
   * that shows it.
   */
  readonly model: string;
}

/** A challenge, as `issueAuthChallenge` returns it. */
export interface Challenge {
  /** The challenge's ID, a 26-character ULID, which `awaitChallenge` and `submitOfflineAnswer` take. */
  readonly challengeId: string;
  /** When the challenge expires unanswered. */
  readonly expiresAt: Date;
  /** The challenge's answer mode, the one the request named. */
  readonly answerMode: AnswerMode;
  /**
   * One entry for each device that can answer a challenge of answer mode
   * `OFFLINE`, at most three, in enrolment order; empty for any other
   * challenge.
   */
  readonly offlineTargets: readonly OfflineTarget[];
}

/**
 * A device that can answer a challenge of answer mode `OFFLINE`, with the
 * request symbol made for it. A symbol is made for one device, and only that
 * device can answer it.
 */
export interface OfflineTarget {
  /** The device's ID, a UUID, passed unchanged to `submitOfflineAnswer` when this target's symbol is the one shown. */
  readonly deviceId: string;
  /** The device's display name, or empty. */
  readonly name: string;
  /**
   * The hardware model the device declared at enrolment, or empty. It is not
   * verified. Neither `name` nor `model` is checked by the server: the
   * terminal shows each as untrusted text, escaped for the page or screen that
   * shows it.
   */
  readonly model: string;
  readonly platform: DevicePlatform;
  /**
   * The text of the request symbol: `YOC:` followed by Base45 characters,
   * drawn unchanged as one QR code in alphanumeric mode. It is not a URL.
   */
  readonly qrEncoded: string;
}

/** A geofence the phone checks: where the user is to be when approving. */
export interface LocationConstraint {
  /** The centre's latitude in degrees, from -90 to 90. */
  readonly latitude: number;
  /** The centre's longitude in degrees, from -180 to 180. */
  readonly longitude: number;
  /** The radius in metres, from 50 to 500,000. */
  readonly radiusMeters: number;
  /** Whether a location outside the radius refuses the approval. */
  readonly enforcement: LocationEnforcement;
}

/** Where the phone found itself, relative to a challenge's geofence. */
export interface LocationResult {
  readonly bucket: LocationBucket;
  readonly accuracy: LocationAccuracy;
}

/** One frame of a challenge's wait stream: a state on the way, or the outcome. Only `APPROVED` authorises access. */
export interface ChallengeResult {
  readonly status: ChallengeStatus;
  /** The user's response, apart from verification. */
  readonly expression: ChallengeExpression;
  /**
   * The phone's signature, on an approved, denied or rejected result of the
   * online ceremony. It is kept as an opaque record: the phone's public key
   * is not available through this API to verify it. For a challenge of
   * answer mode `OFFLINE` it is the 64-byte ECDSA P-256 signature, r then s,
   * of an answer symbol, and it is empty for an approval by code and on a
   * rejected result.
   */
  readonly signature: Uint8Array;
  /** The reason the user chose, on a denied result. */
  readonly declineReason: DeclineReason;
  /** The check that refused the approval, or `WRONG_OFFLINE_ANSWER` for a wrong offline answer, on a rejected result. */
  readonly verificationFailure: VerificationFailure;
  /** Where the phone was, when it reported a location. */
  readonly locationResult: LocationResult | undefined;
  /** When the server sent the frame. */
  readonly emittedAt: Date;
  /**
   * The strength the phone reported, bound into its signed response; set on
   * the phone's answers, declines included, and `UNSPECIFIED` on expiry or
   * supersession. An approval by code of a challenge of answer mode
   * `OFFLINE` is not signed: for it the server records `BIOMETRIC`, the check
   * an offline answer always takes. Only an approved result confirms that the
   * strength meets the challenge's minimum.
   */
  readonly authStrength: AuthStrength;
}

/** An open challenge, pending or delivered. */
export interface ActiveChallenge {
  readonly challengeId: string;
  /** `PENDING` or `DELIVERED`. */
  readonly status: ChallengeStatus;
  /** The text the challenge asks the user to approve. */
  readonly context: Uint8Array;
  /** The challenge's geofence, when it has one. */
  readonly locationConstraint: LocationConstraint | undefined;
  /** When the challenge was issued. */
  readonly issuedAt: Date;
  /** When the challenge expires unanswered. */
  readonly expiresAt: Date;
  /** When a phone received the challenge; `undefined` while it is pending. */
  readonly deliveredAt: Date | undefined;
}

/**
 * An invite to enrol a phone, shown to the user as a QR code. The token and
 * the payload are bearer secrets: each is read as a property, and is not an
 * own property of the invite, so that what prints or copies the invite's own
 * properties, such as `console.dir`, `console.table` and the spread operator,
 * leaves it out. `util.inspect`, and so `console.log`; `toString`, and so
 * `String`, a template literal and the `%s` of `util.format`; and
 * `JSON.stringify` write it as `<redacted N bytes>`, with N its length. A
 * copy of the invite or a Proxy of it cannot read the secrets: it writes each
 * as `<redacted>`.
 */
export class EnrollmentInvite {
  readonly #inviteToken: Uint8Array;
  readonly #qrPayload: Uint8Array;
  /** When the invite can no longer be scanned. */
  readonly expiresAt: Date;

  constructor(inviteToken: Uint8Array, qrPayload: Uint8Array, expiresAt: Date) {
    this.#inviteToken = inviteToken;
    this.#qrPayload = qrPayload;
    this.expiresAt = expiresAt;
  }

  /** The invite's secret token. */
  get inviteToken(): Uint8Array {
    return this.#inviteToken;
  }

  /** What to show as a QR code for the Ydentifi app to scan. */
  get qrPayload(): Uint8Array {
    return this.#qrPayload;
  }

  /** The invite as `JSON.stringify` writes it, each secret as `<redacted N bytes>`. */
  toJSON(): { inviteToken: string; qrPayload: string; expiresAt: Date } {
    return {
      inviteToken: redacted(#inviteToken in this ? this.#inviteToken : undefined),
      qrPayload: redacted(#qrPayload in this ? this.#qrPayload : undefined),
      expiresAt: this.expiresAt,
    };
  }

  /** The invite as text, each secret as `<redacted N bytes>` and the time in RFC 3339 to the second. */
  toString(): string {
    const { inviteToken, qrPayload, expiresAt } = this.toJSON();
    return `EnrollmentInvite{inviteToken: ${inviteToken}, qrPayload: ${qrPayload}, expiresAt: ${timeToSecond(expiresAt)}}`;
  }

  [inspect.custom](): string {
    const { inviteToken, qrPayload, expiresAt } = this.toJSON();
    return `EnrollmentInvite { inviteToken: ${inviteToken}, qrPayload: ${qrPayload}, expiresAt: ${time(expiresAt)} }`;
  }
}

/**
 * An invite to enrol a new phone after a recovery, with the number of the
 * user's devices the recovery revoked. The token and the payload are bearer
 * secrets, kept as {@link EnrollmentInvite} keeps them.
 */
export class RecoveryInvite {
  readonly #inviteToken: Uint8Array;
  readonly #qrPayload: Uint8Array;
  /** When the invite can no longer be scanned. */
  readonly expiresAt: Date;
  /** How many active devices the recovery revoked. */
  readonly revokedDeviceCount: number;

  constructor(inviteToken: Uint8Array, qrPayload: Uint8Array, expiresAt: Date, revokedDeviceCount: number) {
    this.#inviteToken = inviteToken;
    this.#qrPayload = qrPayload;
    this.expiresAt = expiresAt;
    this.revokedDeviceCount = revokedDeviceCount;
  }

  /** The invite's secret token. */
  get inviteToken(): Uint8Array {
    return this.#inviteToken;
  }

  /** What to show as a QR code for the Ydentifi app to scan. */
  get qrPayload(): Uint8Array {
    return this.#qrPayload;
  }

  /** The invite as `JSON.stringify` writes it, each secret as `<redacted N bytes>`. */
  toJSON(): { inviteToken: string; qrPayload: string; expiresAt: Date; revokedDeviceCount: number } {
    return {
      inviteToken: redacted(#inviteToken in this ? this.#inviteToken : undefined),
      qrPayload: redacted(#qrPayload in this ? this.#qrPayload : undefined),
      expiresAt: this.expiresAt,
      revokedDeviceCount: this.revokedDeviceCount,
    };
  }

  /** The invite as text, each secret as `<redacted N bytes>` and the time in RFC 3339 to the second. */
  toString(): string {
    const { inviteToken, qrPayload, expiresAt, revokedDeviceCount } = this.toJSON();
    return (
      `RecoveryInvite{inviteToken: ${inviteToken}, qrPayload: ${qrPayload}, ` +
      `expiresAt: ${timeToSecond(expiresAt)}, revokedDeviceCount: ${revokedDeviceCount}}`
    );
  }

  [inspect.custom](): string {
    const { inviteToken, qrPayload, expiresAt, revokedDeviceCount } = this.toJSON();
    return (
      `RecoveryInvite { inviteToken: ${inviteToken}, qrPayload: ${qrPayload}, ` +
      `expiresAt: ${time(expiresAt)}, revokedDeviceCount: ${revokedDeviceCount} }`
    );
  }
}

/**
 * The material of a user's TOTP setup. All three fields carry the TOTP
 * secret, and are kept as {@link EnrollmentInvite} keeps its secrets: read as
 * properties, left out of what prints or copies the enrolment's own
 * properties, and written as their lengths by `util.inspect`, `toString` and
 * `JSON.stringify`.
 */
export class TOTPEnrollment {
  readonly #qrCodePngBase64: string;
  readonly #totpUrl: string;
  readonly #secretBase32: string;

  constructor(qrCodePngBase64: string, totpUrl: string, secretBase32: string) {
    this.#qrCodePngBase64 = qrCodePngBase64;
    this.#totpUrl = totpUrl;
    this.#secretBase32 = secretBase32;
  }

  /** The TOTP URL as a 255 by 255 QR code: a PNG, base64-encoded. */
  get qrCodePngBase64(): string {
    return this.#qrCodePngBase64;
  }

  /** The `otpauth://totp/` URL. Its label may be changed, for example to show the user's name in an authenticator app. */
  get totpUrl(): string {
    return this.#totpUrl;
  }

  /** The same secret in base32, the form an authenticator app takes as text. */
  get secretBase32(): string {
    return this.#secretBase32;
  }

  /** The enrolment as `JSON.stringify` writes it, each field as `<redacted N bytes>`. */
  toJSON(): { qrCodePngBase64: string; totpUrl: string; secretBase32: string } {
    return {
      qrCodePngBase64: redacted(#qrCodePngBase64 in this ? this.#qrCodePngBase64 : undefined),
      totpUrl: redacted(#totpUrl in this ? this.#totpUrl : undefined),
      secretBase32: redacted(#secretBase32 in this ? this.#secretBase32 : undefined),
    };
  }

  /** The enrolment as text, each field as `<redacted N bytes>`. */
  toString(): string {
    const { qrCodePngBase64, totpUrl, secretBase32 } = this.toJSON();
    return `TOTPEnrollment{qrCodePngBase64: ${qrCodePngBase64}, totpUrl: ${totpUrl}, secretBase32: ${secretBase32}}`;
  }

  [inspect.custom](): string {
    const { qrCodePngBase64, totpUrl, secretBase32 } = this.toJSON();
    return `TOTPEnrollment { qrCodePngBase64: ${qrCodePngBase64}, totpUrl: ${totpUrl}, secretBase32: ${secretBase32} }`;
  }
}

/**
 * How a secret is printed: its length in bytes, a string's as UTF-8. A copy
 * or a Proxy of a value, which cannot read the value's private fields, passes
 * `undefined`, and the secret is printed without its length.
 */
function redacted(secret: Uint8Array | string | undefined): string {
  if (secret === undefined) {
    return "<redacted>";
  }
  const length = typeof secret === "string" ? Buffer.byteLength(secret, "utf8") : secret.byteLength;
  return `<redacted ${length} bytes>`;
}

/** How `util.inspect` prints the time of a value that holds secrets: in ISO 8601, and anything else as `util.inspect` prints it, so that printing never throws. */
function time(value: Date): string {
  return value instanceof Date && !Number.isNaN(value.getTime()) ? value.toISOString() : inspect(value);
}

/** How `toString` writes the time of a value that holds secrets: in RFC 3339 to the second, in UTC, and anything else as `util.inspect` prints it. */
function timeToSecond(value: Date): string {
  return value instanceof Date && !Number.isNaN(value.getTime()) ? value.toISOString().replace(/\.\d{3}Z$/, "Z") : inspect(value);
}

/** The request of an enrolment or a recovery invite. */
export interface InviteRequest {
  /** The user. */
  opaqueId: string;
  /**
   * How long the invite can be scanned, in whole seconds, from 60 to 600;
   * absent or 0 selects 300. A value that is not a whole number from 0 to
   * 4,294,967,295 is refused before any request is sent.
   */
  ttlSeconds?: number | null | undefined;
  /**
   * Up to 256 bytes kept with the invite, as bytes or as text sent in UTF-8.
   * The phone does not show it, and the enrolment does not sign it.
   */
  context?: string | Uint8Array | null | undefined;
}

/** The request of `issueAuthChallenge`. */
export interface IssueAuthChallengeRequest {
  /** The user. */
  opaqueId: string;
  /**
   * The text the phone shows and the user signs, as bytes or as text sent in
   * UTF-8: 16 to 256 bytes of UTF-8 in NFC, and at most 160 bytes for answer
   * mode `OFFLINE`. The README lists the characters the server refuses. An
   * absent context is sent empty, and the server refuses it.
   */
  context?: string | Uint8Array | null | undefined;
  /** The weakest unlock an approval may use. `UNSPECIFIED` is refused by the server. */
  minStrength: AuthStrength;
  /**
   * How long the challenge stays open, in whole seconds, from 30 to 300;
   * absent or 0 selects 60, or 120 for answer mode `OFFLINE`. A value that is
   * not a whole number from 0 to 4,294,967,295 is refused before any request
   * is sent.
   */
  ttlSeconds?: number | null | undefined;
  /** A geofence the phone checks. It is refused for answer mode `OFFLINE`. */
  locationConstraint?: LocationConstraint | null | undefined;
  /**
   * A number from 10 to 99 that the user picks on the phone; absent or 0
   * sets no number. A number is refused for answer mode `OFFLINE`.
   */
  matchCode?: number | null | undefined;
  /**
   * The challenge's ID, a 26-character uppercase ULID, when the relying party
   * chooses it. The same request again with the same ID is refused as
   * already existing, and a different request with it as invalid; absent or
   * empty, the server makes the ID.
   */
  challengeId?: string | null | undefined;
  /** How the user answers: `UNSPECIFIED`, the online ceremony, unless set. */
  answerMode?: AnswerMode | null | undefined;
}

/**
 * The phone whose ban `unbanDevice` lifts: by one of the user's devices,
 * `deviceId`, or by the phone's permanent ID, `permanentId`, as
 * `listDevicesForUser` returned it. One of the two is to be given. Each is
 * sent as given, and one that is absent, `null` or empty is sent unset; the
 * server refuses both and neither. After `deleteUser`, which deletes the
 * devices and keeps their bans, the permanent ID is the only way to name the
 * phone.
 */
export interface BannedPhone {
  deviceId?: string | null | undefined;
  permanentId?: string | null | undefined;
}

/**
 * The answer to a challenge of answer mode `OFFLINE`: the code the user
 * typed, 8 ASCII digits with leading zeros kept and without the space the
 * phone shows between its two halves; or the text the terminal's reader
 * returned for the phone's answer symbol, `YOA:` followed by 120 Base45
 * characters, whose carriage returns and line feeds at its end, which a
 * reader appends, are removed before it is checked and sent.
 */
export type OfflineAnswer = { code: string; answerText?: undefined } | { answerText: string; code?: undefined };

/** The names of an enum's wire values, and the wire values of its names. */
export class WireEnum<Name extends string> {
  readonly #names: ReadonlyMap<number, Name>;
  readonly #values: ReadonlyMap<string, number>;

  constructor(names: Readonly<Record<number, Name>>) {
    const entries = Object.entries(names).map(([value, name]): [number, Name] => [Number(value), name]);
    this.#names = new Map(entries);
    this.#values = new Map(entries.map(([value, name]) => [name, value]));
  }

  /** The name of a wire value; `UNKNOWN_<n>` for a value the SDK does not know. */
  name(value: number): Name | UnknownValue {
    return this.#names.get(value) ?? `UNKNOWN_${value}`;
  }

  /**
   * The wire value of a name, or of `UNKNOWN_<n>` for a 32-bit value `n`;
   * `undefined` for anything else.
   */
  value(name: unknown): number | undefined {
    if (typeof name !== "string") {
      return undefined;
    }
    const known = this.#values.get(name);
    if (known !== undefined) {
      return known;
    }
    const m = /^UNKNOWN_(0|-?[1-9][0-9]{0,9})$/.exec(name);
    const n = Number(m?.[1]);
    return m !== null && n >= -2_147_483_648 && n <= 2_147_483_647 ? n : undefined;
  }
}

// The names of the wire values, by number. A unit test holds each table to
// the enum the bindings generate.

export const userStatusNames = new WireEnum<UserStatus>({ 0: "UNSPECIFIED", 1: "ACTIVE", 2: "LOCKED" });

export const devicePlatformNames = new WireEnum<DevicePlatform>({ 0: "UNSPECIFIED", 1: "IOS", 2: "ANDROID" });

export const deviceStatusNames = new WireEnum<DeviceStatus>({ 0: "UNSPECIFIED", 1: "ACTIVE", 3: "INACTIVE", 4: "BANNED" });

export const challengeStatusNames = new WireEnum<ChallengeStatus>({
  0: "UNSPECIFIED",
  1: "PENDING",
  2: "DELIVERED",
  3: "APPROVED",
  4: "DENIED",
  5: "EXPIRED",
  6: "SUPERSEDED",
  7: "DISMISSED",
  8: "REJECTED",
});

export const challengeExpressionNames = new WireEnum<ChallengeExpression>({
  0: "UNSPECIFIED",
  1: "APPROVED",
  2: "DECLINED",
  3: "DISMISSED",
});

export const declineReasonNames = new WireEnum<DeclineReason>({
  0: "UNSPECIFIED",
  1: "NOT_ME",
  2: "SECURITY_CONCERN",
  3: "WRONG_DETAILS",
  4: "CANCELLED",
});

export const verificationFailureNames = new WireEnum<VerificationFailure>({
  0: "UNSPECIFIED",
  1: "LOCATION_MISMATCH",
  2: "WRONG_MATCH_CODE",
  3: "WRONG_OFFLINE_ANSWER",
});

export const answerModeNames = new WireEnum<AnswerMode>({ 0: "UNSPECIFIED", 1: "OFFLINE" });

export const authStrengthNames = new WireEnum<AuthStrength>({ 0: "UNSPECIFIED", 1: "DEVICE_ACCESS", 2: "BIOMETRIC" });

export const locationBucketNames = new WireEnum<LocationBucket>({
  0: "UNSPECIFIED",
  1: "WITHIN_RADIUS",
  2: "NEAR",
  3: "FAR",
  4: "UNAVAILABLE",
  5: "DENIED_BY_USER",
});

export const locationAccuracyNames = new WireEnum<LocationAccuracy>({ 0: "UNSPECIFIED", 1: "HIGH", 2: "MEDIUM", 3: "LOW" });

export const locationEnforcementNames = new WireEnum<LocationEnforcement>({ 0: "UNSPECIFIED", 1: "ADVISORY", 2: "REQUIRED" });

export const errorReasonNames = new WireEnum<ErrorReason>({
  0: "UNSPECIFIED",
  1: "USER_NOT_FOUND",
  2: "USER_ALREADY_EXISTS",
  3: "USER_LOCKED",
  4: "MAX_USERS_REACHED",
  20: "DEVICE_NOT_FOUND",
  21: "MAX_DEVICES_REACHED",
  22: "DEVICE_BANNED",
  40: "CHALLENGE_NOT_FOUND",
  41: "CHALLENGE_ALREADY_TERMINAL",
  42: "NO_ACTIVE_DEVICE_FOR_USER",
  43: "CHALLENGE_ALREADY_EXISTS",
  44: "MIN_STRENGTH_REQUIRED",
  45: "DEVICE_INCAPABLE",
  46: "AUTH_STRENGTH_REQUIRED",
  47: "AUTH_STRENGTH_INSUFFICIENT",
  48: "CHALLENGE_TOO_SOON",
  49: "ANSWER_MODE_MISMATCH",
  50: "NO_OFFLINE_DEVICE_FOR_USER",
  60: "TOTP_NOT_ENROLLED",
  61: "TOTP_SECRET_KEY_UNAVAILABLE",
  62: "TOTP_LOCKED",
  80: "ENROLLMENT_INVITE_EXPIRED",
  81: "ENROLLMENT_INVITE_ALREADY_EXISTS",
  82: "RECOVERY_INVITE_ALREADY_EXISTS",
  100: "LICENSE_USER_CAP_REACHED",
  101: "LICENSE_EXPIRED",
  102: "LICENSE_VIOLATED",
  120: "RATE_LIMIT_EXCEEDED",
  140: "MTLS_CERT_REFUSED",
  141: "MTLS_CERT_EXPIRED",
  142: "PERMISSION_DENIED",
  160: "INVALID_ARGUMENT",
  180: "NOT_IMPLEMENTED",
  181: "SERVER_INTERNAL",
  182: "SERVER_UNAVAILABLE",
  183: "SERVER_TIMEOUT",
  200: "APP_VERSION_TOO_OLD",
});
