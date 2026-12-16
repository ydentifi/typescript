// The errors the client throws.
//
// Every error is a YdentifiError. A status error, the answer of the server or
// of the transport to a call, is the class of its gRPC code, which the
// server's reason narrows in three cases; its code is in `code`. The status
// that grpc-js gives a stream reset with ENHANCE_YOUR_CALM, as the server
// does for too many pings, is read as the transport's UNAVAILABLE. The other
// SDKs read a GOAWAY with that code the same way; the Rust SDK reads a
// per-stream reset with it as ResourceExhausted, and Node's own per-stream
// resets also become Unavailable. A local
// refusal made before any answer has no code: an invalid configuration
// (ConfigurationError), an answer that cannot be read
// (MalformedResponseError), or an argument refused before it is sent
// (InvalidArgumentError).

import { WireType } from "@bufbuild/protobuf/wire";
import { status as Status, type Metadata, type ServiceError } from "@grpc/grpc-js";

import { ErrorDetail } from "./proto/protos/identity/errors.js";
import { ErrorReason, errorReasonNames } from "./types.js";
import { strictReader } from "./wire.js";

/** The details of an error, each absent when the answer does not carry it. */
export interface YdentifiErrorDetails {
  /** The gRPC status code of a status error. */
  code?: number | undefined;
  /** The server's reason; `UNSPECIFIED` when absent. */
  reason?: ErrorReason | undefined;
  /** The call's W3C trace ID. */
  traceId?: string | undefined;
  /** The request field that failed validation. */
  field?: string | undefined;
  /** What the refusal refers to. */
  subject?: string | undefined;
  /** The time from which the refused call is admitted again. */
  autoExpiresAt?: Date | undefined;
}

/**
 * The end of the message, in the text of an UnavailableError that carries no
 * reason: a failed TLS handshake can read as a network fault.
 */
const UNAVAILABLE_HINT =
  "; if the server is reachable, the TLS handshake may have failed: " +
  "check the CA bundle, the server name and the client certificate";

/** The base class of every error the client throws. */
export class YdentifiError extends Error {
  override name = "YdentifiError";
  /**
   * The gRPC status code of a status error, the answer of the server or of
   * the transport to a call; `undefined` for a local refusal.
   */
  readonly code: number | undefined;
  /** The server's reason, or `UNSPECIFIED` when the answer carries none. */
  readonly reason: ErrorReason;
  /**
   * The call's W3C trace ID, 32 hexadecimal characters, when the server sent
   * one. It allows the deployment's operators to find the call in the
   * server's logs.
   */
  readonly traceId: string | undefined;
  /** The request field that failed validation, when the server named one. */
  readonly field: string | undefined;
  /**
   * What the refusal refers to, when the server named it: the opaque ID on a
   * refusal about the user, such as `USER_NOT_FOUND`.
   */
  readonly subject: string | undefined;
  /**
   * The time from which the refused call is admitted again, set on
   * `RATE_LIMIT_EXCEEDED` from a per-user limit and on `CHALLENGE_TOO_SOON`.
   */
  readonly autoExpiresAt: Date | undefined;

  constructor(message: string, details: YdentifiErrorDetails = {}, options?: ErrorOptions) {
    super(message, options);
    this.code = details.code;
    this.reason = details.reason ?? ErrorReason.UNSPECIFIED;
    this.traceId = details.traceId;
    this.field = details.field;
    this.subject = details.subject;
    this.autoExpiresAt = details.autoExpiresAt;
  }

  /**
   * The text of the error: `ydentifi: ` and the message, then the trace ID
   * as ` (trace_id=<trace ID>)` when there is one. An UnavailableError with
   * no reason adds, after the message, that the TLS handshake may have
   * failed. The message itself is the one received.
   */
  override toString(): string {
    let text = `ydentifi: ${this.message}`;
    if (this.code === Status.UNAVAILABLE && this.reason === ErrorReason.UNSPECIFIED) {
      text += UNAVAILABLE_HINT;
    }
    if (this.traceId !== undefined) {
      text += ` (trace_id=${this.traceId})`;
    }
    return text;
  }
}

/**
 * The user, device or challenge does not exist for the calling relying party.
 * Another relying party's receives the same answer.
 */
export class NotFoundError extends YdentifiError {
  override name = "NotFoundError";
}

/** What the call would create already exists. */
export class AlreadyExistsError extends YdentifiError {
  override name = "AlreadyExistsError";
}

/**
 * The server refused the client certificate after the TLS handshake: it names
 * no relying party the server knows, or it expired after the connection
 * opened. A certificate the handshake refuses is an UnavailableError, since
 * no gRPC status is sent.
 */
export class UnauthenticatedError extends YdentifiError {
  override name = "UnauthenticatedError";
}

/** The deployment's operator has disabled the relying party. */
export class PermissionDeniedError extends YdentifiError {
  override name = "PermissionDeniedError";
}

/**
 * A per-user limit is spent (`RATE_LIMIT_EXCEEDED`), or the relying party
 * holds as many users as it may (`MAX_USERS_REACHED`).
 */
export class ResourceExhaustedError extends YdentifiError {
  override name = "ResourceExhaustedError";
}

/**
 * A challenge was refused because the user's newest challenge is still open
 * and less than 15 seconds old (`CHALLENGE_TOO_SOON`). The refusal spends
 * none of the user's attempts; `autoExpiresAt` is the time from which a new
 * challenge is admitted.
 */
export class ChallengeTooSoonError extends ResourceExhaustedError {
  override name = "ChallengeTooSoonError";
}

/** The state of the user or of the deployment does not allow the call; `reason` names the state. */
export class FailedPreconditionError extends YdentifiError {
  override name = "FailedPreconditionError";
}

/** An enrolment invite was refused because the user has three active devices (`MAX_DEVICES_REACHED`). */
export class DeviceLimitReachedError extends FailedPreconditionError {
  override name = "DeviceLimitReachedError";
}

/**
 * 100 consecutive incorrect codes have locked the user's TOTP verification
 * (`TOTP_LOCKED`). A new TOTP secret lifts the lock.
 */
export class TOTPLockedError extends FailedPreconditionError {
  override name = "TOTPLockedError";
}

/**
 * The server refused the request as invalid, and `field` names the field; or
 * the client refused an argument before sending it, such as text with no
 * UTF-8 encoding, in which case `code` is `undefined`.
 */
export class InvalidArgumentError extends YdentifiError {
  override name = "InvalidArgumentError";
}

/**
 * An offline answer of the wrong form, refused before anything was sent. It
 * is a local refusal: `code` is `undefined`. The server's own
 * `INVALID_ARGUMENT` is an InvalidArgumentError, never this.
 */
export class MalformedOfflineAnswerError extends InvalidArgumentError {
  override name = "MalformedOfflineAnswerError";
}

/**
 * The server could not be reached or closed the connection, the TLS
 * handshake failed, or the deployment holds more users than its license
 * allows (`LICENSE_USER_CAP_REACHED`).
 */
export class UnavailableError extends YdentifiError {
  override name = "UnavailableError";
}

/**
 * A concurrent call on the same user, device or key held a lock too long. The
 * call changed nothing and may be made again.
 */
export class AbortedError extends YdentifiError {
  override name = "AbortedError";
}

/** The call ran past its deadline, or past the server's own limit. */
export class DeadlineExceededError extends YdentifiError {
  override name = "DeadlineExceededError";
}

/** The call was cancelled, as is every call in flight or made after {@link Client.close}. */
export class CancelledError extends YdentifiError {
  override name = "CancelledError";
}

/** The server failed. `traceId` allows the deployment's operators to find the call in the server's logs. */
export class InternalError extends YdentifiError {
  override name = "InternalError";
}

/** The server does not implement the call. */
export class UnimplementedError extends YdentifiError {
  override name = "UnimplementedError";
}

/** An answer of the server could not be read, such as a time that is not RFC 3339. */
export class MalformedResponseError extends YdentifiError {
  override name = "MalformedResponseError";
}

/**
 * The client's configuration is missing, invalid or conflicting. A file is
 * named by its base name only.
 */
export class ConfigurationError extends YdentifiError {
  override name = "ConfigurationError";
}

type ErrorClass = new (message: string, details?: YdentifiErrorDetails, options?: ErrorOptions) => YdentifiError;

/** The class of each gRPC code that has a kind; any other code is a plain YdentifiError. */
const classByCode: ReadonlyMap<number, ErrorClass> = new Map<number, ErrorClass>([
  [Status.NOT_FOUND, NotFoundError],
  [Status.ALREADY_EXISTS, AlreadyExistsError],
  [Status.UNAUTHENTICATED, UnauthenticatedError],
  [Status.PERMISSION_DENIED, PermissionDeniedError],
  [Status.RESOURCE_EXHAUSTED, ResourceExhaustedError],
  [Status.FAILED_PRECONDITION, FailedPreconditionError],
  [Status.INVALID_ARGUMENT, InvalidArgumentError],
  [Status.UNAVAILABLE, UnavailableError],
  [Status.ABORTED, AbortedError],
  [Status.DEADLINE_EXCEEDED, DeadlineExceededError],
  [Status.CANCELLED, CancelledError],
  [Status.INTERNAL, InternalError],
  [Status.UNIMPLEMENTED, UnimplementedError],
]);

/** The class a reason selects, under the code it belongs with only. */
function classOf(code: number, reason: ErrorReason): ErrorClass {
  if (code === Status.RESOURCE_EXHAUSTED && reason === ErrorReason.CHALLENGE_TOO_SOON) {
    return ChallengeTooSoonError;
  }
  if (code === Status.FAILED_PRECONDITION && reason === ErrorReason.MAX_DEVICES_REACHED) {
    return DeviceLimitReachedError;
  }
  if (code === Status.FAILED_PRECONDITION && reason === ErrorReason.TOTP_LOCKED) {
    return TOTPLockedError;
  }
  return classByCode.get(code) ?? YdentifiError;
}

/**
 * The text that grpc-js gives, under RESOURCE_EXHAUSTED, to a call whose
 * stream the server reset with ENHANCE_YOUR_CALM, as the server does when it
 * closes a connection that pings more often than it allows (GOAWAY
 * too_many_pings). The server's own RESOURCE_EXHAUSTED carries an
 * ErrorDetail or another text.
 */
export const CALM_RESET_TEXT = "Bandwidth exhausted or memory limit exceeded";

/**
 * Returns the error of a gRPC status, with the fields of the first
 * ErrorDetail among its details. The details are read only when they decode
 * and carry the call's own code and message; an ErrorDetail that does not
 * decode is skipped, and one whose time no Date holds is read as none. A
 * RESOURCE_EXHAUSTED with no ErrorDetail and the text of a stream reset with
 * ENHANCE_YOUR_CALM is the transport's, and is an UnavailableError: grpc-js
 * gives no other mark of the reset. The other SDKs read a GOAWAY with that
 * code the same way; the Rust SDK reads a per-stream reset with it as
 * ResourceExhausted. The message is kept as received.
 */
export function statusError(code: number, message: string, metadata?: Metadata, cause?: unknown): YdentifiError {
  const detail = metadata === undefined ? undefined : firstErrorDetail(metadata, code, message);
  const reason = detail === undefined ? ErrorReason.UNSPECIFIED : errorReasonNames.name(detail.reason);
  const kindCode =
    code === Status.RESOURCE_EXHAUSTED && detail === undefined && message === CALM_RESET_TEXT ? Status.UNAVAILABLE : code;
  const details: YdentifiErrorDetails = { code: kindCode, reason };
  if (detail !== undefined) {
    details.traceId = nonEmpty(detail.traceId);
    details.field = nonEmpty(detail.field);
    details.subject = nonEmpty(detail.subject);
    details.autoExpiresAt = unixMs(detail.autoExpiresAtUnixMs);
  }
  const ErrorClass = classOf(kindCode, reason);
  return new ErrorClass(message, details, cause === undefined ? undefined : { cause });
}

/** Returns the error of a call that grpc-js ended with a status. */
export function serviceError(err: ServiceError): YdentifiError {
  return statusError(err.code, err.details, err.metadata, err);
}

/** The error of a call made on, or in flight at, a closed client. */
export function closedError(): CancelledError {
  return new CancelledError("the client is closed", { code: Status.CANCELLED });
}

/**
 * The error of a call whose deadline has passed, before it was sent or while
 * it was in flight. The cause, when given, is the error that grpc-js gave the
 * call.
 */
export function deadlineError(cause?: unknown): DeadlineExceededError {
  return new DeadlineExceededError(
    "the call's deadline has passed",
    { code: Status.DEADLINE_EXCEEDED },
    cause === undefined ? undefined : { cause },
  );
}

/**
 * The error of a call that its AbortSignal ended: a DeadlineExceededError
 * when the signal's reason is a timeout, as from AbortSignal.timeout, and a
 * CancelledError otherwise. The reason is the error's cause.
 */
export function abortError(signal: AbortSignal): YdentifiError {
  const reason: unknown = signal.reason;
  if (reason instanceof Error && reason.name === "TimeoutError") {
    return new DeadlineExceededError("the call's signal timed out", { code: Status.DEADLINE_EXCEEDED }, { cause: reason });
  }
  return new CancelledError("the call was cancelled by its signal", { code: Status.CANCELLED }, { cause: reason });
}

/** The type of the ErrorDetail message, as the URL of an Any names it. */
const ERROR_DETAIL_TYPE = "identity.ErrorDetail";

/** The trailer that carries a status's details as a google.rpc.Status. */
const DETAILS_TRAILER = "grpc-status-details-bin";

/**
 * Returns the first ErrorDetail among the details of a status, skipping
 * details of other types and details that do not decode. The details are
 * read only when the trailer decodes as a google.rpc.Status whose code and
 * message are the call's own. An ErrorDetail whose time no Date holds is
 * read as none, and the error is then as for a status with no detail.
 * grpc-js gives several trailers of the details as one value.
 */
function firstErrorDetail(metadata: Metadata, code: number, message: string): ErrorDetail | undefined {
  const [value] = metadata.get(DETAILS_TRAILER);
  if (!(value instanceof Uint8Array)) {
    return undefined;
  }
  const status = decodeStatus(value);
  if (status === undefined || status.code !== code || status.message !== message) {
    return undefined;
  }
  for (const any of status.details) {
    if (any.typeUrl.slice(any.typeUrl.lastIndexOf("/") + 1) !== ERROR_DETAIL_TYPE) {
      continue;
    }
    let detail: ErrorDetail;
    try {
      detail = ErrorDetail.decode(strictReader(any.value));
    } catch {
      continue;
    }
    return detail.autoExpiresAtUnixMs > 0n && unixMs(detail.autoExpiresAtUnixMs) === undefined ? undefined : detail;
  }
  return undefined;
}

/** A google.rpc.Status: its code, its message and its details. */
interface RpcStatus {
  code: number;
  message: string;
  details: Any[];
}

/** A google.protobuf.Any: a message and the URL of its type. */
interface Any {
  typeUrl: string;
  value: Uint8Array;
}

/**
 * Decodes a google.rpc.Status: the code is field 1, the message field 2, and
 * each detail, a google.protobuf.Any, field 3. Bytes that do not decode, in
 * the status or in any detail, give `undefined`.
 */
function decodeStatus(bytes: Uint8Array): RpcStatus | undefined {
  const status: RpcStatus = { code: 0, message: "", details: [] };
  try {
    const reader = strictReader(bytes);
    while (reader.pos < reader.len) {
      const [field, wireType] = reader.tag();
      if (field === 1 && wireType === WireType.Varint) {
        status.code = reader.int32();
      } else if (field === 2 && wireType === WireType.LengthDelimited) {
        status.message = reader.string();
      } else if (field === 3 && wireType === WireType.LengthDelimited) {
        status.details.push(decodeAny(reader.bytes()));
      } else {
        reader.skip(wireType, field);
      }
    }
  } catch {
    return undefined;
  }
  return status;
}

/** Decodes a google.protobuf.Any: the type URL is field 1, the value field 2. */
function decodeAny(bytes: Uint8Array): Any {
  const any: Any = { typeUrl: "", value: new Uint8Array() };
  const reader = strictReader(bytes);
  while (reader.pos < reader.len) {
    const [field, wireType] = reader.tag();
    if (field === 1 && wireType === WireType.LengthDelimited) {
      any.typeUrl = reader.string();
    } else if (field === 2 && wireType === WireType.LengthDelimited) {
      any.value = reader.bytes();
    } else {
      reader.skip(wireType, field);
    }
  }
  return any;
}

function nonEmpty(s: string): string | undefined {
  return s === "" ? undefined : s;
}

/** The time of a count of milliseconds since the Unix epoch; `undefined` for 0 or less, or a time no Date holds. */
function unixMs(ms: bigint): Date | undefined {
  if (ms <= 0n) {
    return undefined;
  }
  const date = new Date(Number(ms));
  return Number.isNaN(date.getTime()) ? undefined : date;
}
