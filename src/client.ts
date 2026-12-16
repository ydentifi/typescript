// The client of the relying-party API.

import { isIPv6 } from "node:net";
import type { SecureContext } from "node:tls";

import type { BinaryReader } from "@bufbuild/protobuf/wire";
import {
  Client as GrpcClient,
  Metadata,
  status as Status,
  type ClientUnaryCall,
  type ServiceError,
} from "@grpc/grpc-js";

import { Channels } from "./channels.js";
import { type ClientOptions, type Config, MAX_TIMER, resolveConfig } from "./config.js";
import {
  bulkFrameIds,
  exportPageUsers,
  toActiveChallenge,
  toChallenge,
  toChallengeResult,
  toDevice,
  toEnrollmentInvite,
  toRecoveryInvite,
  toTotpEnrollment,
  toUser,
} from "./convert.js";
import {
  InvalidArgumentError,
  YdentifiError,
  abortError,
  closedError,
  deadlineError,
  serviceError,
} from "./errors.js";
import {
  AwaitChallengeFrame,
  BanDeviceResponse,
  BulkCreateUsersFrame,
  CreateUserResponse,
  DeleteUserResponse,
  ExportUsersResponse,
  GetUserResponse,
  IdentityServiceService,
  IssueAuthChallengeResponse,
  IssueEnrollmentInviteResponse,
  IssueRecoveryInviteResponse,
  IssueUserTotpEnrollmentResponse,
  ListActiveChallengesResponse,
  ListDevicesForUserResponse,
  RevokeDeviceResponse,
  SubmitOfflineAnswerResponse,
  UnbanDeviceResponse,
  UnlockUserRequestLimitsResponse,
  UpdateUserStatusResponse,
  VerifyUserTotpResponse,
} from "./proto/protos/identity/identity_service.js";
import { CertificateFiles } from "./renewal.js";
import {
  authChallengeRequest,
  checkBoolean,
  checkText,
  enumValue,
  inviteRequest,
  offlineAnswerRequest,
  optionalText,
  uint32,
  unbanRequest,
} from "./request.js";
import { channelCredentials } from "./tls.js";
import {
  type ActiveChallenge,
  type BannedPhone,
  type Challenge,
  type ChallengeResult,
  type ChallengeStatus,
  type Device,
  type EnrollmentInvite,
  type InviteRequest,
  type IssueAuthChallengeRequest,
  type OfflineAnswer,
  type RecoveryInvite,
  type TOTPEnrollment,
  type User,
  type UserStatus,
  challengeStatusNames,
  userStatusNames,
} from "./types.js";
import { strictReader } from "./wire.js";

/**
 * The settings of one call. A setting that is `undefined` or `null` is not
 * given, except `timeout`, which `null` sets to no limit.
 */
export interface CallOptions {
  /**
   * The time at which the call ends with a DeadlineExceededError. Given
   * alone, it replaces the client's timeout; given with `timeout`, the
   * earlier of the two ends the call.
   */
  deadline?: Date | null | undefined;
  /**
   * The milliseconds after which the call ends with a
   * DeadlineExceededError, in place of the client's timeout; `null` sets no
   * limit. The time of a stream is counted from its first read.
   */
  timeout?: number | null | undefined;
  /**
   * A signal that cancels the call: the call ends with a
   * DeadlineExceededError when the signal's reason is a `TimeoutError`, as
   * from `AbortSignal.timeout`, and with a CancelledError otherwise. The
   * server is told that the call ended.
   */
  signal?: AbortSignal | null | undefined;
}

/**
 * The longest timeout that gRPC carries to the server, 99,999,999 hours; a
 * deadline further away is not set.
 */
const MAX_TIMEOUT = 99_999_999 * 3_600_000;

/**
 * The shortest time between two reads of the certificate files, in
 * milliseconds. The constructor's read is the first.
 */
const RENEWAL_INTERVAL = 60_000;

/** A method of the service, as the bindings describe it. */
interface Method<Request> {
  readonly path: string;
  readonly requestSerialize: (value: Request) => Buffer;
}

/** The message type of a method's response, as the bindings describe it. */
interface ResponseType<Message> {
  decode(input: BinaryReader): Message;
}

/** A call in flight, which close cancels. */
interface Cancellable {
  cancel(): void;
}

/**
 * A client of the Ydentifi relying-party API.
 *
 * The constructor reads the settings it is not given from the environment,
 * and reads and parses the TLS material; it makes no connection. Every call
 * shares one connection.
 *
 * A certificate given as files is read again before a call, at most once in
 * 60 seconds; the constructor's read is the first. A valid pair that differs
 * from the one in use is presented on a new channel from that call onwards;
 * the calls in flight finish on the channel they started on, which is closed
 * once they end. A connection that gRPC opens again on its own, as while
 * calls wait for a server that does not answer, presents the pair in use.
 *
 * Every call carries the verification name as its HTTP/2 authority, without
 * a port, and an IPv6 address in brackets.
 *
 * A method that is not a stream returns a promise, rejected with a
 * {@link YdentifiError} on failure. A stream, of `bulkCreateUsers`,
 * `exportUsers` and `awaitChallenge`, is an async generator read with
 * `for await`: its call starts at the first read, every failure is thrown
 * from the read, and the stream ends after an error. The items of the
 * messages a stream holds at its end are yielded before its error. A stream
 * takes messages from gRPC while fewer than 16 wait unread in it; a status
 * other than OK, that of a deadline or a cancellation included, drops the
 * messages that gRPC holds beyond them. Leaving the loop, by `break`,
 * `return` or a throw, cancels the call, as do the stream's signal, timeout
 * or deadline, and `close`. A read that waits for the server is ended
 * by the signal, the timeout or the deadline, or by `close`: the generator's
 * own `return()`, called while a read is pending, waits for that read to end
 * before it cancels the call, as every async generator queues its calls.
 */
export class Client {
  readonly #config: Config;
  readonly #channels: Channels<GrpcClient>;
  /** The certificate files, when the certificate is given as files. */
  readonly #files: CertificateFiles | undefined;
  /** The read of the certificate files in progress, which concurrent calls wait for. */
  #renewal: Promise<void> | undefined;
  /** The time, by `performance.now()`, before which the certificate files are not read again. */
  #nextRead: number;
  readonly #calls = new Set<Cancellable>();
  /** Aborted by close, which ends the calls that wait to start. */
  readonly #closing = new AbortController();

  /**
   * Builds a client from its options and the environment.
   *
   * @throws ConfigurationError when a required setting is missing, a setting
   *   is invalid or conflicts with another, or the certificate, key or CA
   *   bundle cannot be read or parsed. A file is named by its base name only.
   */
  constructor(options?: ClientOptions | null) {
    this.#config = resolveConfig(options, process.env);
    this.#nextRead = performance.now() + RENEWAL_INTERVAL;
    if (this.#config.files !== undefined) {
      this.#files = new CertificateFiles(this.#config.files, this.#config.identity, this.#config.ca, this.#config.logger);
    }
    this.#channels = new Channels(this.#open(this.#config.context));
  }

  /**
   * Creates an anonymous user and returns its opaque ID, 64 lowercase
   * hexadecimal characters.
   *
   * A ResourceExhaustedError with the reason `MAX_USERS_REACHED` means that
   * the relying party holds as many users as the operator allows; deleting a
   * user frees a place at once.
   */
  async createUser(options?: CallOptions | null): Promise<string> {
    const response = await this.#unary(IdentityServiceService.createUser, CreateUserResponse, {}, options);
    return response.opaqueId;
  }

  /**
   * Creates `count` users in one streamed call and yields their opaque IDs.
   * One idempotency key is always used with one count: a call again under
   * the key first yields the users the key already created that still exist,
   * then creates the rest, so an ID may come from more than one call. When
   * the relying party's user cap stops the creation, the stream ends without
   * an error after fewer than `count` IDs.
   *
   * A `count` that is not a whole number from 0 to 4,294,967,295 is refused
   * at the first read, before anything is sent. The server refuses with an
   * InvalidArgumentError a `count` out of its range (`field` is `count`), a
   * key that is empty, too long or holds NUL, or a key used before with
   * another count (`field` is `idempotency_key`); with a
   * ResourceExhaustedError (`RATE_LIMIT_EXCEEDED`) a new key while the
   * relying party already holds 1,000 keys; and with an AbortedError
   * (`SERVER_UNAVAILABLE`) a call while another call under the same key holds
   * it, which may be repeated with the same key.
   */
  async *bulkCreateUsers(
    count: number,
    idempotencyKey: string,
    options?: CallOptions | null,
  ): AsyncGenerator<string, void, undefined> {
    const request = { count: uint32("count", count), idempotencyKey: checkText("idempotencyKey", idempotencyKey) };
    yield* this.#stream(IdentityServiceService.bulkCreateUsers, BulkCreateUsersFrame, request, bulkFrameIds, options);
  }

  /**
   * Returns a user of the calling relying party.
   *
   * A NotFoundError with the reason `USER_NOT_FOUND` names the opaque ID in
   * its `subject` when no such user exists for the relying party.
   */
  async getUser(opaqueId: string, options?: CallOptions | null): Promise<User> {
    const request = { opaqueId: checkText("opaqueId", opaqueId) };
    const response = await this.#unary(IdentityServiceService.getUser, GetUserResponse, request, options);
    return toUser(response);
  }

  /**
   * Yields every user of the calling relying party, in no particular order:
   * after the opaque ID `startAfterId`, when one is given, to resume an
   * export; absent, `null` or empty, from the start.
   *
   * An InvalidArgumentError whose `field` is `start_after_user_id` means that
   * `startAfterId` names no user of the relying party, including one deleted
   * since the export returned it. The export is then resumed from the ID
   * before it, or started again.
   */
  async *exportUsers(startAfterId?: string | null, options?: CallOptions | null): AsyncGenerator<User, void, undefined> {
    const request = { startAfterUserId: optionalText("startAfterId", startAfterId) };
    yield* this.#stream(IdentityServiceService.exportUsers, ExportUsersResponse, request, exportPageUsers, options);
  }

  /**
   * Locks a user, with the status `LOCKED`, or unlocks one, with `ACTIVE`.
   *
   * The server refuses an unknown user with a NotFoundError
   * (`USER_NOT_FOUND`), another status with an InvalidArgumentError, and a
   * call while a status change or a TOTP enrolment of the same user is in
   * flight with an AbortedError (`SERVER_UNAVAILABLE`), which may be
   * repeated.
   */
  async updateUserStatus(opaqueId: string, status: UserStatus, options?: CallOptions | null): Promise<void> {
    const request = { opaqueId: checkText("opaqueId", opaqueId), status: enumValue("status", userStatusNames, status) };
    await this.#unary(IdentityServiceService.updateUserStatus, UpdateUserStatusResponse, request, options);
  }

  /**
   * Deletes a user with its devices and challenges. The bans of its devices'
   * phones remain. An unknown user is a NotFoundError (`USER_NOT_FOUND`).
   */
  async deleteUser(opaqueId: string, options?: CallOptions | null): Promise<void> {
    const request = { opaqueId: checkText("opaqueId", opaqueId) };
    await this.#unary(IdentityServiceService.deleteUser, DeleteUserResponse, request, options);
  }

  /**
   * Restores every attempt of every per-user limit of a user. It is meant
   * for the end of a recovery, after unanswered challenges of a lost phone
   * have spent the user's attempts; before a recovery it would also lift the
   * protection the limits give against a flood of approval requests.
   *
   * An unknown user is a NotFoundError (`USER_NOT_FOUND`); a call after this
   * user's unlocks are spent, 3 and then one back every 10 minutes, is a
   * ResourceExhaustedError (`RATE_LIMIT_EXCEEDED`).
   */
  async unlockUserRequestLimits(opaqueId: string, options?: CallOptions | null): Promise<void> {
    const request = { opaqueId: checkText("opaqueId", opaqueId) };
    await this.#unary(IdentityServiceService.unlockUserRequestLimits, UnlockUserRequestLimitsResponse, request, options);
  }

  /**
   * Returns a user's devices in every status: active, inactive and banned.
   * Each carries the permanent ID of its phone for the user, which differs
   * for every user, relying party and deployment. An unknown user is a
   * NotFoundError (`USER_NOT_FOUND`).
   */
  async listDevicesForUser(opaqueId: string, options?: CallOptions | null): Promise<Device[]> {
    const request = { opaqueId: checkText("opaqueId", opaqueId) };
    const response = await this.#unary(IdentityServiceService.listDevicesForUser, ListDevicesForUserResponse, request, options);
    return response.devices.map(toDevice);
  }

  /**
   * Moves a device from active to inactive and ends the user's open
   * challenges. Revoking a device that is not active succeeds and changes
   * nothing. The user's TOTP secret is not replaced.
   *
   * A NotFoundError (`DEVICE_NOT_FOUND`), whose `subject` is the device ID
   * sent, means that the user has no device with that ID under the relying
   * party; an unknown opaque ID, another user's device and another relying
   * party's all receive the same answer.
   */
  async revokeDevice(opaqueId: string, deviceId: string, options?: CallOptions | null): Promise<void> {
    const request = { opaqueId: checkText("opaqueId", opaqueId), deviceId: checkText("deviceId", deviceId) };
    await this.#unary(IdentityServiceService.revokeDevice, RevokeDeviceResponse, request, options);
  }

  /**
   * Bans the phone of one of a user's devices from the calling relying
   * party, by its permanent ID for the user, and returns how many of the
   * user's active devices on that phone the ban moved to banned: 0 or 1. The
   * phone is banned for the user whatever the status of the device named. If
   * the ban moves the user's active device, the user's challenges still
   * waiting for an answer end `EXPIRED`. A ban reaches no other user. The
   * user's TOTP secret is not replaced.
   *
   * The server refuses an unknown device as `revokeDevice` does, and a
   * `reason` over 512 bytes or holding NUL with an InvalidArgumentError.
   */
  async banDevice(opaqueId: string, deviceId: string, reason: string, options?: CallOptions | null): Promise<number> {
    const request = {
      opaqueId: checkText("opaqueId", opaqueId),
      deviceId: checkText("deviceId", deviceId),
      reason: checkText("reason", reason),
    };
    const response = await this.#unary(IdentityServiceService.banDevice, BanDeviceResponse, request, options);
    return response.cascadedDeviceCount;
  }

  /**
   * Lifts the user's ban on a phone, named by one of the user's devices or
   * by its permanent ID. The user's banned devices on that phone move to
   * inactive, not to active. Lifting a ban that does not exist succeeds and
   * changes nothing. With a permanent ID, the server checks only the form of
   * `opaqueId`, so the opaque ID of a deleted user is accepted.
   *
   * The phone's IDs are sent as given: the server refuses both and neither
   * with an InvalidArgumentError. By device, an unknown device is refused as
   * `revokeDevice` refuses it.
   */
  async unbanDevice(opaqueId: string, phone: BannedPhone, options?: CallOptions | null): Promise<void> {
    await this.#unary(IdentityServiceService.unbanDevice, UnbanDeviceResponse, unbanRequest(opaqueId, phone), options);
  }

  /**
   * Returns a user's open challenges: those pending or delivered. An unknown
   * user is a NotFoundError (`USER_NOT_FOUND`).
   */
  async listActiveChallenges(opaqueId: string, options?: CallOptions | null): Promise<ActiveChallenge[]> {
    const request = { opaqueId: checkText("opaqueId", opaqueId) };
    const response = await this.#unary(
      IdentityServiceService.listActiveChallenges,
      ListActiveChallengesResponse,
      request,
      options,
    );
    return response.challenges.map(toActiveChallenge);
  }

  /**
   * Returns the user's TOTP secret when `reuseExisting` is true, or replaces
   * it with a new one when it is false. A new secret is sent to every device
   * the user still has, and lifts a TOTP lock.
   *
   * The server refuses an unknown user with a NotFoundError
   * (`USER_NOT_FOUND`); a locked user with a FailedPreconditionError
   * (`USER_LOCKED`); a stored secret that cannot be read, when
   * `reuseExisting` is true, with a FailedPreconditionError
   * (`TOTP_SECRET_KEY_UNAVAILABLE`); a call after the user's enrolment
   * attempts are spent with a ResourceExhaustedError (`RATE_LIMIT_EXCEEDED`);
   * and a call while a status change or a TOTP enrolment of the same user is
   * in flight with an AbortedError (`SERVER_UNAVAILABLE`), which may be
   * repeated.
   */
  async issueUserTotpEnrollment(
    opaqueId: string,
    reuseExisting: boolean,
    options?: CallOptions | null,
  ): Promise<TOTPEnrollment> {
    const request = {
      opaqueId: checkText("opaqueId", opaqueId),
      reuseExisting: checkBoolean("reuseExisting", reuseExisting),
    };
    const response = await this.#unary(
      IdentityServiceService.issueUserTotpEnrollment,
      IssueUserTotpEnrollmentResponse,
      request,
      options,
    );
    return toTotpEnrollment(response);
  }

  /**
   * Checks a six-digit TOTP code. It returns true for a valid code, and
   * false for an incorrect code or a code already accepted once.
   *
   * The server refuses a code that is not 6 ASCII digits with an
   * InvalidArgumentError (`field` is `totp_code`); an unknown user with a
   * NotFoundError (`USER_NOT_FOUND`); a locked user with a
   * FailedPreconditionError (`USER_LOCKED`); a user whose codes are locked
   * after 100 consecutive wrong codes with a TOTPLockedError; a stored secret
   * that cannot be read with a FailedPreconditionError
   * (`TOTP_SECRET_KEY_UNAVAILABLE`); a call after the user's attempts are
   * spent with a ResourceExhaustedError (`RATE_LIMIT_EXCEEDED`); and a call
   * while another check of the same user is in flight with an AbortedError
   * (`SERVER_UNAVAILABLE`), which may be repeated.
   */
  async verifyUserTotp(opaqueId: string, code: string, options?: CallOptions | null): Promise<boolean> {
    // The skew is left to the server's default, as the other SDKs leave it.
    const request = { opaqueId: checkText("opaqueId", opaqueId), totpCode: checkText("code", code), skew: 0 };
    const response = await this.#unary(IdentityServiceService.verifyUserTotp, VerifyUserTotpResponse, request, options);
    return response.valid;
  }

  /**
   * Issues an invite that the user scans with the Ydentifi app to enrol a
   * phone.
   *
   * The server refuses an unknown user with a NotFoundError
   * (`USER_NOT_FOUND`); a locked user with a FailedPreconditionError
   * (`USER_LOCKED`); a user who already has 3 active devices with a
   * DeviceLimitReachedError, after which one of the user's devices is
   * revoked and the invite issued again; a TTL or a context out of bounds
   * with an InvalidArgumentError; and a call after the user's invite
   * attempts are spent with a ResourceExhaustedError (`RATE_LIMIT_EXCEEDED`).
   */
  async issueEnrollmentInvite(request: InviteRequest, options?: CallOptions | null): Promise<EnrollmentInvite> {
    const response = await this.#unary(
      IdentityServiceService.issueEnrollmentInvite,
      IssueEnrollmentInviteResponse,
      inviteRequest(request),
      options,
    );
    return toEnrollmentInvite(response);
  }

  /**
   * Revokes every active device of the user and issues an invite to enrol a
   * new phone. The server takes the call as the authority, so the relying
   * party authenticates the user out of band first. The revoked phones keep
   * the TOTP secret until `issueUserTotpEnrollment` replaces it.
   *
   * The server refuses an unknown user with a NotFoundError
   * (`USER_NOT_FOUND`); a locked user with a FailedPreconditionError
   * (`USER_LOCKED`); a TTL or a context out of bounds with an
   * InvalidArgumentError; and a call after the user's recovery attempts are
   * spent with a ResourceExhaustedError (`RATE_LIMIT_EXCEEDED`).
   */
  async issueRecoveryInvite(request: InviteRequest, options?: CallOptions | null): Promise<RecoveryInvite> {
    const response = await this.#unary(
      IdentityServiceService.issueRecoveryInvite,
      IssueRecoveryInviteResponse,
      inviteRequest(request),
      options,
    );
    return toRecoveryInvite(response);
  }

  /**
   * Issues a challenge to the user. In the online ceremony the user's phones
   * receive it; for answer mode `OFFLINE` it is not sent to them, and the
   * challenge's `offlineTargets` hold a request symbol for each phone that
   * can answer offline.
   *
   * The server refuses an unknown user with a NotFoundError
   * (`USER_NOT_FOUND`); a user with no active device with a NotFoundError
   * (`NO_ACTIVE_DEVICE_FOR_USER`); a locked user with a
   * FailedPreconditionError (`USER_LOCKED`); answer mode `OFFLINE` when no
   * active device can answer offline with a FailedPreconditionError
   * (`NO_OFFLINE_DEVICE_FOR_USER`); a minimum strength no active device can
   * meet with a FailedPreconditionError (`DEVICE_INCAPABLE`); a minimum
   * strength of `UNSPECIFIED` with an InvalidArgumentError
   * (`MIN_STRENGTH_REQUIRED`); a field out of bounds or malformed, or a
   * challenge ID used before for a different request, with an
   * InvalidArgumentError whose `field` names it; a challenge ID used before
   * for this same request with an AlreadyExistsError
   * (`CHALLENGE_ALREADY_EXISTS`); a challenge while the user's newest one is
   * still open and less than 15 seconds old with a ChallengeTooSoonError,
   * admitted again at its `autoExpiresAt`; and a call after the user's
   * challenge attempts are spent with a ResourceExhaustedError
   * (`RATE_LIMIT_EXCEEDED`).
   *
   * An answer of another answer mode than the request's, as a server that
   * does not offer offline approval gives, is a MalformedResponseError, and
   * the online challenge it issued runs to its expiry. So is an answer of
   * answer mode `OFFLINE` with no target, or with a target whose symbol is
   * not `YOC:` followed by Base45 characters: the terminal has no symbol it
   * may draw.
   */
  async issueAuthChallenge(request: IssueAuthChallengeRequest, options?: CallOptions | null): Promise<Challenge> {
    const wire = authChallengeRequest(request);
    const response = await this.#unary(IdentityServiceService.issueAuthChallenge, IssueAuthChallengeResponse, wire, options);
    return toChallenge(response, wire.answerMode);
  }

  /**
   * Yields the frames of a challenge's wait. The first frame is the
   * challenge's state, which may already be its outcome; the server ends the
   * stream after the first terminal frame (see {@link isTerminal}). The
   * server holds the stream open until the challenge is answered, or until 5
   * seconds after it expires, and then sends `EXPIRED`. A stream has no
   * timeout unless its options set one.
   *
   * The server refuses an unknown challenge with a NotFoundError
   * (`CHALLENGE_NOT_FOUND`), whose `subject` is the ID sent, and an ID that
   * is not a ULID with an InvalidArgumentError (`field` is `challenge_id`).
   */
  async *awaitChallenge(challengeId: string, options?: CallOptions | null): AsyncGenerator<ChallengeResult, void, undefined> {
    const request = { challengeId: checkText("challengeId", challengeId) };
    yield* this.#stream(
      IdentityServiceService.awaitChallenge,
      AwaitChallengeFrame,
      request,
      (frame) => [toChallengeResult(frame)],
      options,
    );
  }

  /**
   * Submits the answer to a challenge of answer mode `OFFLINE` that the user
   * brought back to the terminal, and returns the challenge's status after
   * the answer is evaluated: `APPROVED`, `DENIED` or `REJECTED`. The
   * evaluated answer ends the challenge, whatever its outcome. Only
   * `APPROVED` authorises access.
   *
   * `deviceId` names the device whose request symbol the terminal showed, as
   * the target's `deviceId` named it; it is sent as given, and the server
   * evaluates it with the answer: an ID that does not name a target of the
   * challenge, in the 36-character form of a UUID, ends the challenge
   * `REJECTED`.
   *
   * The form of the answer is checked before anything is sent. An answer
   * that gives both a code and an answer text, or neither, a code that is
   * not 8 ASCII digits, and an answer text that does not begin `YOA:`, is not
   * 124 bytes, holds a character outside the Base45 alphabet or does not
   * decode to 80 bytes, are refused with a MalformedOfflineAnswerError, whose
   * `code` is `undefined`. The challenge is then left as it was, and the
   * answer may be entered again.
   *
   * Each challenge is bound to the terminal session that issued it: the
   * relying party keeps the challenge ID, and the device ID of the symbol
   * shown, with that session on its own server, and submits an answer for
   * that session only. The challenge ID is printed in the request symbol and
   * is not a secret.
   *
   * The server refuses an ID that is not a ULID with an InvalidArgumentError
   * (`field` is `challenge_id`); an unknown challenge with a NotFoundError
   * (`CHALLENGE_NOT_FOUND`); a challenge not issued for answer mode `OFFLINE`
   * with a FailedPreconditionError (`ANSWER_MODE_MISMATCH`); a challenge that
   * has ended, or is past its expiry, with a FailedPreconditionError
   * (`CHALLENGE_ALREADY_TERMINAL`); a user locked while the call was under
   * way with a FailedPreconditionError (`USER_LOCKED`); and, on a server that
   * does not offer offline approval, the call with an UnimplementedError. A
   * refusal evaluates nothing and leaves the challenge as it was. After a
   * call that ends without an answer, as at its deadline, the challenge's
   * state is read with `awaitChallenge` before the answer is sent again: a
   * challenge still `PENDING` did not receive it.
   */
  async submitOfflineAnswer(
    challengeId: string,
    deviceId: string,
    answer: OfflineAnswer,
    options?: CallOptions | null,
  ): Promise<ChallengeStatus> {
    const request = offlineAnswerRequest(challengeId, deviceId, answer);
    const response = await this.#unary(
      IdentityServiceService.submitOfflineAnswer,
      SubmitOfflineAnswerResponse,
      request,
      options,
    );
    return challengeStatusNames.name(response.status);
  }

  /**
   * Closes the client's connections. Calls and streams in flight, calls that
   * wait to start, and calls made after the close end with a CancelledError.
   * A second close does nothing.
   */
  close(): void {
    if (this.#closing.signal.aborted) {
      return;
    }
    this.#closing.abort();
    for (const call of this.#calls) {
      call.cancel();
    }
    this.#channels.close();
  }

  /** Makes a unary call, whose response is decoded as `responseType`. */
  async #unary<Request, Response>(
    method: Method<Request>,
    responseType: ResponseType<Response>,
    request: Request,
    options: CallOptions | null | undefined,
  ): Promise<Response> {
    const { deadline, signal } = callSettings(options, this.#config.timeout);
    await this.#start(deadline, signal);
    return new Promise<Response>((resolve, reject) => {
      // The client may be closed, or the signal aborted, after the wait to
      // start and before the call is made: the check and the call are made in
      // one step. A throw here rejects the promise.
      this.#checkOpen(deadline, signal);
      const channel = this.#channels.current;
      let call: ClientUnaryCall | undefined;
      let done = false;
      const onAbort = () => call?.cancel();
      call = channel.makeUnaryRequest(
        method.path,
        method.requestSerialize,
        deserializer(responseType),
        request,
        new Metadata(),
        deadline === undefined ? {} : { deadline },
        (err: ServiceError | null, response?: Response) => {
          done = true;
          // A call whose callback runs before makeUnaryRequest returns is
          // not recorded as started, nor in the calls in flight.
          if (call !== undefined) {
            this.#calls.delete(call);
            this.#channels.ended(channel);
          }
          signal?.removeEventListener("abort", onAbort);
          if (err !== null) {
            reject(callError(err, deadline, signal, this.#closing.signal));
          } else {
            resolve(response as Response);
          }
        },
      );
      if (!done) {
        this.#channels.started(channel);
        this.#calls.add(call);
        signal?.addEventListener("abort", onAbort, { once: true });
      }
    });
  }

  /**
   * Makes a call whose answer is a stream of messages, each decoded as
   * `messageType`, and yields the items that `items` reads from each. The
   * stream has no timeout unless its options set one. The client's close,
   * the signal and the deadline cancel the call; its status, CANCELLED or
   * DEADLINE_EXCEEDED, follows the messages the call's stream holds, which
   * are yielded first, and grpc-js drops the messages it holds beyond them.
   * A stream that the server ends with OK ends without an error. Leaving the
   * loop early cancels the call.
   */
  async *#stream<Request, Message, Item>(
    method: Method<Request>,
    messageType: ResponseType<Message>,
    request: Request,
    items: (message: Message) => Iterable<Item>,
    options: CallOptions | null | undefined,
  ): AsyncGenerator<Item, void, undefined> {
    const { deadline, signal } = callSettings(options, null);
    await this.#start(deadline, signal);
    // The client may be closed, or the signal aborted, after the wait to
    // start and before the call is made: the check and the call are made in
    // one step.
    this.#checkOpen(deadline, signal);
    const channel = this.#channels.current;
    const call = channel.makeServerStreamRequest(
      method.path,
      method.requestSerialize,
      deserializer(messageType),
      request,
      new Metadata(),
      deadline === undefined ? {} : { deadline },
    );
    this.#channels.started(channel);
    // grpc-js gives a status other than OK as an "error" event, also after
    // the loop below has stopped reading, as when the call is cancelled. The
    // loop reads the event; this listener keeps a later one from going
    // unhandled.
    call.on("error", () => {});
    const onAbort = () => call.cancel();
    signal?.addEventListener("abort", onAbort, { once: true });
    this.#calls.add(call);
    try {
      // The call's stream, a Node Readable, keeps the messages grpc-js passed
      // to it, at most 16 unread, and gives a status other than OK after
      // them, as the error of a read: the async iterator throws the error
      // once the stream's buffer is empty. grpc-js drops the messages it
      // decoded and had not passed to the stream.
      for await (const message of call as AsyncIterable<Message>) {
        for (const item of items(message)) {
          yield item;
        }
      }
    } catch (err) {
      throw isServiceError(err) ? callError(err, deadline, signal, this.#closing.signal) : err;
    } finally {
      call.cancel();
      this.#calls.delete(call);
      signal?.removeEventListener("abort", onAbort);
      this.#channels.ended(channel);
    }
  }

  /**
   * Waits for what a call needs before it starts. A call that cannot start,
   * as the client is closed, the signal is aborted or the deadline has
   * passed, ends with its error at once, before anything is sent. The call is
   * then made on the current channel, after a check of the same kind made in
   * the same step.
   */
  async #start(deadline: number | undefined, signal: AbortSignal | undefined): Promise<void> {
    this.#checkOpen(deadline, signal);
    await untilStart(this.#renewIfDue(), deadline, signal, this.#closing.signal);
  }

  /**
   * Throws the error of a call that is to go no further: the client is
   * closed, the signal is aborted, or the deadline has passed.
   */
  #checkOpen(deadline: number | undefined, signal: AbortSignal | undefined): void {
    if (this.#closing.signal.aborted) {
      throw closedError();
    }
    if (signal?.aborted) {
      throw abortError(signal);
    }
    if (deadline !== undefined && deadline <= Date.now()) {
      throw deadlineError();
    }
  }

  /**
   * Reads the certificate files before a call, when they are given as files
   * and no read has started in the last 60 seconds. A call made while a read
   * is in progress waits for it.
   */
  async #renewIfDue(): Promise<void> {
    const files = this.#files;
    if (files === undefined) {
      return;
    }
    if (this.#renewal === undefined && performance.now() >= this.#nextRead) {
      this.#nextRead = performance.now() + RENEWAL_INTERVAL;
      this.#renewal = this.#renew(files).finally(() => {
        this.#renewal = undefined;
      });
    }
    if (this.#renewal !== undefined) {
      await this.#renewal;
    }
  }

  /** Reads the certificate files, and moves the calls to a new channel when they hold a renewed pair. */
  async #renew(files: CertificateFiles): Promise<void> {
    const context = await files.read();
    if (context !== undefined && !this.#closing.signal.aborted) {
      this.#channels.replace(this.#open(context));
    }
  }

  /**
   * Opens a channel whose connections use a TLS context. The channel's
   * default authority sets the `:authority` of each call only: grpc-js sends
   * the TLS server name of `grpc.ssl_target_name_override`, and the channel's
   * credentials verify the server's certificate against the verification
   * name.
   */
  #open(context: SecureContext): GrpcClient {
    return new GrpcClient(this.#config.target, channelCredentials(context, this.#config.verificationName), {
      ...this.#config.channelOptions,
      "grpc.default_authority": authority(this.#config.verificationName),
    });
  }
}

/**
 * Returns the HTTP/2 authority of every call: the verification name as it
 * is, without a port, and an IPv6 address in brackets.
 */
export function authority(verificationName: string): string {
  return isIPv6(verificationName) ? `[${verificationName}]` : verificationName;
}

/**
 * Returns the error of a call that grpc-js ended with a status, by what
 * {@link callEnd} reads as its end.
 */
export function callError(
  err: ServiceError,
  deadline: number | undefined,
  signal: AbortSignal | undefined,
  closing: AbortSignal,
): YdentifiError {
  switch (callEnd(err.code, deadline, signal, closing)) {
    case "close":
      return closedError();
    case "signal":
      return abortError(signal as AbortSignal);
    case "deadline":
      return deadlineError(err);
    case "status":
      return serviceError(err);
  }
}

/**
 * Returns what ended a call that grpc-js ended with the status code `code`.
 * A cancellation is the client's close, or else the call's signal, when
 * either is behind it. Otherwise a cancellation once the call's deadline has
 * passed is the deadline: the server may reset the call at its deadline
 * before the timer of grpc-js fires, and grpc-js reports the reset as a
 * cancellation. Any other end is the status itself.
 */
export function callEnd(
  code: number,
  deadline: number | undefined,
  signal: AbortSignal | undefined,
  closing: AbortSignal,
): "close" | "signal" | "deadline" | "status" {
  if (code === Status.CANCELLED) {
    if (closing.aborted) {
      return "close";
    }
    if (signal?.aborted) {
      return "signal";
    }
    if (deadline !== undefined && deadline <= Date.now()) {
      return "deadline";
    }
  }
  return "status";
}

/**
 * Returns the function that decodes a response of a message type, with a
 * reader that refuses a text field that is not UTF-8. A response that does
 * not decode, such a field included, makes the function throw, and grpc-js
 * then ends the call with INTERNAL.
 */
function deserializer<Message>(type: ResponseType<Message>): (bytes: Buffer) => Message {
  return (bytes) => type.decode(strictReader(bytes));
}

/** Reports whether an error is a status of grpc-js, as against an error of the client's own. */
function isServiceError(err: unknown): err is ServiceError {
  return err instanceof Error && !(err instanceof YdentifiError) && typeof (err as Partial<ServiceError>).code === "number";
}

/**
 * Waits for what a call needs before it starts, such as the read of the
 * certificate files. The wait ends, as the call would once started, at the
 * call's deadline with a DeadlineExceededError, on its signal with the
 * signal's error, and on the client's close with a CancelledError.
 */
export function untilStart<T>(
  work: Promise<T>,
  deadline: number | undefined,
  signal: AbortSignal | undefined,
  closing: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let timer: NodeJS.Timeout | undefined;
    const settle = (outcome: () => void) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      closing.removeEventListener("abort", onClose);
      outcome();
    };
    const onAbort = () => settle(() => reject(abortError(signal as AbortSignal)));
    const onClose = () => settle(() => reject(closedError()));
    if (closing.aborted) {
      reject(closedError());
      return;
    }
    if (signal?.aborted) {
      reject(abortError(signal));
      return;
    }
    if (deadline !== undefined && deadline - Date.now() <= MAX_TIMER) {
      timer = setTimeout(() => settle(() => reject(deadlineError())), Math.max(0, deadline - Date.now()));
    }
    signal?.addEventListener("abort", onAbort, { once: true });
    closing.addEventListener("abort", onClose, { once: true });
    work.then(
      (value) => settle(() => resolve(value)),
      (err: unknown) => settle(() => reject(err)),
    );
  });
}

/**
 * Checks the settings of a call and returns its deadline, in milliseconds
 * since the epoch or `undefined` for none, and its signal. The deadline is the
 * earlier of the deadline and the timeout given, or else the client's
 * timeout, which a stream is given as `null`. A setting of the wrong kind is
 * refused with a local InvalidArgumentError, before anything is sent.
 */
export function callSettings(
  options: CallOptions | null | undefined,
  clientTimeout: number | null,
): { deadline: number | undefined; signal: AbortSignal | undefined } {
  if (options === undefined || options === null) {
    options = {};
  } else if (typeof options !== "object") {
    throw new InvalidArgumentError("the call options are not an object");
  }
  const deadline = options.deadline ?? undefined;
  const timeout = options.timeout;
  const signal = options.signal ?? undefined;
  if (deadline !== undefined && !(deadline instanceof Date && !Number.isNaN(deadline.getTime()))) {
    throw new InvalidArgumentError("deadline is not a valid Date");
  }
  if (timeout !== undefined && timeout !== null && !(typeof timeout === "number" && Number.isFinite(timeout) && timeout >= 0)) {
    throw new InvalidArgumentError("timeout is not a number of milliseconds, 0 or more");
  }
  if (signal !== undefined && !(signal instanceof AbortSignal)) {
    throw new InvalidArgumentError("signal is not an AbortSignal");
  }
  const now = Date.now();
  const ends: number[] = [];
  if (deadline !== undefined) {
    ends.push(deadline.getTime());
  }
  const limit = timeout !== undefined ? timeout : deadline === undefined ? clientTimeout : null;
  if (limit === 0) {
    // A timeout of 0 has run when the call starts.
    ends.push(now);
  } else if (limit !== null) {
    // Date.now() drops the part of the current millisecond that has passed,
    // so an end counted from it could fall up to 1 ms before the timeout has
    // run; one more millisecond keeps the end at or after it.
    ends.push(now + limit + 1);
  }
  const end = ends.length === 0 ? undefined : Math.min(...ends);
  return { deadline: end === undefined || end - now > MAX_TIMEOUT ? undefined : end, signal };
}
