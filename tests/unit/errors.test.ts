import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";

import { BinaryWriter } from "@bufbuild/protobuf/wire";
import { Metadata, status as Status } from "@grpc/grpc-js";

import * as sdk from "../../src/index.js";
import {
  CALM_RESET_TEXT,
  abortError,
  closedError,
  deadlineError,
  statusError,
} from "../../src/errors.js";
import { ErrorDetail } from "../../src/proto/protos/identity/errors.js";

const TRACE_ID = "0123456789abcdef0123456789abcdef";

/** A google.protobuf.Any. */
function any(typeUrl: string, value: Uint8Array): Uint8Array {
  return new BinaryWriter().uint32(10).string(typeUrl).uint32(18).bytes(value).finish();
}

function detail(reason: number, autoExpiresAtUnixMs = 1_893_456_000_000n): Uint8Array {
  return ErrorDetail.encode({
    reason,
    traceId: TRACE_ID,
    field: "opaque_id",
    subject: "a".repeat(64),
    autoExpiresAtUnixMs,
  }).finish();
}

/** A google.rpc.Status of a code, a message and the Any messages given. */
function rpcStatus(code: number, message: string, ...details: Uint8Array[]): Uint8Array {
  const status = new BinaryWriter().uint32(8).int32(code).uint32(18).string(message);
  for (const d of details) {
    status.uint32(26).bytes(d);
  }
  return status.finish();
}

/** The trailers that carry status details. */
function detailsTrailer(bytes: Uint8Array): Metadata {
  const metadata = new Metadata();
  metadata.set("grpc-status-details-bin", Buffer.from(bytes));
  return metadata;
}

/** The trailers of a status whose message is "refused" and whose details are the Any messages given. */
function trailers(code: number, ...details: Uint8Array[]): Metadata {
  return detailsTrailer(rpcStatus(code, "refused", ...details));
}

const ERROR_DETAIL = "type.googleapis.com/identity.ErrorDetail";

describe("the error of a status", () => {
  test("SDK-070: the class follows the code, and a reason narrows it only under its own code", () => {
    const cases: [number, number, new (...args: never[]) => sdk.YdentifiError, (new (...args: never[]) => sdk.YdentifiError)?][] = [
      [Status.NOT_FOUND, 1, sdk.NotFoundError],
      [Status.ALREADY_EXISTS, 43, sdk.AlreadyExistsError],
      [Status.UNAUTHENTICATED, 140, sdk.UnauthenticatedError],
      [Status.PERMISSION_DENIED, 142, sdk.PermissionDeniedError],
      [Status.RESOURCE_EXHAUSTED, 120, sdk.ResourceExhaustedError],
      [Status.RESOURCE_EXHAUSTED, 48, sdk.ChallengeTooSoonError, sdk.ResourceExhaustedError],
      [Status.FAILED_PRECONDITION, 101, sdk.FailedPreconditionError],
      [Status.FAILED_PRECONDITION, 21, sdk.DeviceLimitReachedError, sdk.FailedPreconditionError],
      [Status.FAILED_PRECONDITION, 62, sdk.TOTPLockedError, sdk.FailedPreconditionError],
      [Status.FAILED_PRECONDITION, 48, sdk.FailedPreconditionError],
      [Status.RESOURCE_EXHAUSTED, 21, sdk.ResourceExhaustedError],
      [Status.INVALID_ARGUMENT, 160, sdk.InvalidArgumentError],
      [Status.UNAVAILABLE, 100, sdk.UnavailableError],
      [Status.ABORTED, 182, sdk.AbortedError],
      [Status.DEADLINE_EXCEEDED, 183, sdk.DeadlineExceededError],
      [Status.CANCELLED, 0, sdk.CancelledError],
      [Status.INTERNAL, 181, sdk.InternalError],
      [Status.UNIMPLEMENTED, 180, sdk.UnimplementedError],
    ];
    for (const [code, reason, cls, parent] of cases) {
      const err = statusError(code, "refused", trailers(code, any(ERROR_DETAIL, detail(reason))));
      assert.equal(err.constructor, cls, `${code}/${reason}: ${err.name}`);
      assert.ok(err instanceof sdk.YdentifiError && err instanceof Error);
      if (parent !== undefined) {
        assert.ok(err instanceof parent, `${err.name} is not a ${parent.name}`);
      }
      assert.equal(err.name, cls.name);
      assert.equal(err.code, code);
      assert.equal(err.traceId, TRACE_ID);
      assert.equal(err.field, "opaque_id");
      assert.equal(err.subject, "a".repeat(64));
      assert.deepEqual(err.autoExpiresAt, new Date(1_893_456_000_000));
    }
  });

  test("SDK-074: (a) a reason the SDK does not know keeps its number and narrows nothing", () => {
    const err = statusError(Status.RESOURCE_EXHAUSTED, "refused", trailers(8, any(ERROR_DETAIL, detail(999))));
    assert.equal(err.constructor, sdk.ResourceExhaustedError);
    assert.equal(err.reason, "UNKNOWN_999");
    assert.equal(err.traceId, TRACE_ID);
    assert.equal(err.field, "opaque_id");
  });

  test("SDK-074: (b) a code the SDK does not know is a plain YdentifiError with its details", () => {
    for (const code of [Status.UNKNOWN, Status.OUT_OF_RANGE, Status.DATA_LOSS, 99]) {
      const err = statusError(code, "refused", trailers(code, any(ERROR_DETAIL, detail(181))));
      assert.equal(err.constructor, sdk.YdentifiError);
      assert.equal(err.code, code);
      assert.equal(err.reason, sdk.ErrorReason.SERVER_INTERNAL);
      assert.equal(err.traceId, TRACE_ID);
    }
  });

  test("SDK-074: (c) the first ErrorDetail among the details is read", () => {
    const err = statusError(
      Status.NOT_FOUND,
      "refused",
      trailers(
        5,
        any("type.googleapis.com/google.rpc.DebugInfo", new Uint8Array([10, 1, 120])),
        any(ERROR_DETAIL, new Uint8Array([0x0a])),
        any(ERROR_DETAIL, detail(1)),
        any(ERROR_DETAIL, detail(20)),
      ),
    );
    assert.equal(err.reason, sdk.ErrorReason.USER_NOT_FOUND);
  });

  test("a field of an Any that the client does not read is skipped", () => {
    const withExtra = new BinaryWriter().uint32(24).uint32(7).uint32(10).string(ERROR_DETAIL).uint32(18).bytes(detail(1)).finish();
    const err = statusError(Status.NOT_FOUND, "refused", trailers(5, withExtra));
    assert.equal(err.reason, sdk.ErrorReason.USER_NOT_FOUND);
  });

  test("a field of a google.rpc.Status that the client does not read is skipped", () => {
    const withExtra = new BinaryWriter()
      .uint32(8)
      .int32(5)
      .uint32(18)
      .string("refused")
      .uint32(32)
      .uint32(7)
      .uint32(26)
      .bytes(any(ERROR_DETAIL, detail(1)))
      .finish();
    const err = statusError(Status.NOT_FOUND, "refused", detailsTrailer(withExtra));
    assert.equal(err.reason, sdk.ErrorReason.USER_NOT_FOUND);
    assert.equal(err.traceId, TRACE_ID);
  });

  test("details that hold no ErrorDetail leave the error without one", () => {
    const err = statusError(
      Status.NOT_FOUND,
      "refused",
      trailers(5, any("type.googleapis.com/google.rpc.DebugInfo", new Uint8Array([10, 1, 120]))),
    );
    assert.equal(err.constructor, sdk.NotFoundError);
    assert.equal(err.reason, sdk.ErrorReason.UNSPECIFIED);
    assert.equal(err.traceId, undefined);
    assert.equal(err.subject, undefined);
  });

  test("details that do not decode leave the error without them", () => {
    const metadata = new Metadata();
    metadata.set("grpc-status-details-bin", Buffer.from([0xff, 0xff, 0xff]));
    const err = statusError(Status.NOT_FOUND, "refused", metadata);
    assert.equal(err.constructor, sdk.NotFoundError);
    assert.equal(err.reason, sdk.ErrorReason.UNSPECIFIED);
    assert.equal(err.traceId, undefined);
    assert.equal(statusError(Status.NOT_FOUND, "refused").reason, sdk.ErrorReason.UNSPECIFIED);
  });

  test("an empty detail field is absent, and a retry time of 0 is absent", () => {
    const empty = ErrorDetail.encode({ reason: 1, traceId: "", field: "", subject: "", autoExpiresAtUnixMs: 0n }).finish();
    const err = statusError(Status.NOT_FOUND, "refused", trailers(5, any(ERROR_DETAIL, empty)));
    assert.equal(err.reason, sdk.ErrorReason.USER_NOT_FOUND);
    assert.equal(err.traceId, undefined);
    assert.equal(err.field, undefined);
    assert.equal(err.subject, undefined);
    assert.equal(err.autoExpiresAt, undefined);
  });

  test("SDK-ERR-005: (3) a detail whose retry time no Date holds is read as no detail", () => {
    const far = statusError(Status.RESOURCE_EXHAUSTED, "refused", trailers(8, any(ERROR_DETAIL, detail(120, 2n ** 62n))));
    assert.equal(far.constructor, sdk.ResourceExhaustedError);
    assert.equal(far.reason, sdk.ErrorReason.UNSPECIFIED);
    assert.equal(far.traceId, undefined);
    assert.equal(far.field, undefined);
    assert.equal(far.subject, undefined);
    assert.equal(far.autoExpiresAt, undefined);
    const last = statusError(Status.RESOURCE_EXHAUSTED, "refused", trailers(8, any(ERROR_DETAIL, detail(120, 8_640_000_000_000_000n))));
    assert.deepEqual(last.autoExpiresAt, new Date(8_640_000_000_000_000));
  });

  test("SDK-ERR-005: (1) details whose code or message is not the call's are ignored", () => {
    const otherCode = statusError(Status.NOT_FOUND, "refused", trailers(Status.FAILED_PRECONDITION, any(ERROR_DETAIL, detail(21))));
    assert.equal(otherCode.constructor, sdk.NotFoundError);
    assert.equal(otherCode.code, Status.NOT_FOUND);
    assert.equal(otherCode.message, "refused");
    assert.equal(otherCode.reason, sdk.ErrorReason.UNSPECIFIED);
    assert.equal(otherCode.traceId, undefined);
    assert.equal(otherCode.subject, undefined);
    const otherMessage = statusError(Status.NOT_FOUND, "not found", trailers(Status.NOT_FOUND, any(ERROR_DETAIL, detail(1))));
    assert.equal(otherMessage.constructor, sdk.NotFoundError);
    assert.equal(otherMessage.message, "not found");
    assert.equal(otherMessage.reason, sdk.ErrorReason.UNSPECIFIED);
    assert.equal(otherMessage.traceId, undefined);
    const same = statusError(Status.NOT_FOUND, "not found", detailsTrailer(rpcStatus(5, "not found", any(ERROR_DETAIL, detail(1)))));
    assert.equal(same.reason, sdk.ErrorReason.USER_NOT_FOUND);
    assert.equal(same.traceId, TRACE_ID);
  });

  test("SDK-ERR-005: (1) details that decode only in part are ignored whole", () => {
    const good = any(ERROR_DETAIL, detail(1));
    const full = rpcStatus(5, "refused", good, any("type.googleapis.com/google.rpc.DebugInfo", new Uint8Array([10, 1, 120])));
    assert.equal(statusError(Status.NOT_FOUND, "refused", detailsTrailer(full)).reason, sdk.ErrorReason.USER_NOT_FOUND);
    const cut = statusError(Status.NOT_FOUND, "refused", detailsTrailer(full.subarray(0, full.length - 2)));
    assert.equal(cut.constructor, sdk.NotFoundError);
    assert.equal(cut.reason, sdk.ErrorReason.UNSPECIFIED);
    assert.equal(cut.traceId, undefined);
    // A type URL that is not UTF-8 is a google.protobuf.Any that does not decode.
    const badUrl = new BinaryWriter().uint32(10).bytes(new Uint8Array([0xff])).finish();
    assert.equal(
      statusError(Status.NOT_FOUND, "refused", trailers(5, good, badUrl)).reason,
      sdk.ErrorReason.UNSPECIFIED,
    );
    // A status message that is not UTF-8 is a google.rpc.Status that does not decode.
    const badMessage = new BinaryWriter().uint32(8).int32(5).uint32(18).bytes(new Uint8Array([0xff])).uint32(26).bytes(good).finish();
    assert.equal(statusError(Status.NOT_FOUND, "\ufffd", detailsTrailer(badMessage)).reason, sdk.ErrorReason.UNSPECIFIED);
  });

  test("SDK-ERR-005: (2) an ErrorDetail whose text is not UTF-8 is skipped, and the next one read", () => {
    const badText = new BinaryWriter().uint32(8).int32(20).uint32(18).bytes(new Uint8Array([0xc3, 0x28])).finish();
    const err = statusError(Status.NOT_FOUND, "refused", trailers(5, any(ERROR_DETAIL, badText), any(ERROR_DETAIL, detail(1))));
    assert.equal(err.reason, sdk.ErrorReason.USER_NOT_FOUND);
    assert.equal(err.traceId, TRACE_ID);
  });

  test("SDK-ERR-004, SDK-ERR-015: the message is the one received, and the text adds ydentifi: and the trace ID", () => {
    const traced = statusError(Status.NOT_FOUND, "refused", trailers(5, any(ERROR_DETAIL, detail(1))));
    assert.equal(traced.message, "refused");
    assert.equal(String(traced), `ydentifi: refused (trace_id=${TRACE_ID})`);
    assert.equal(`${traced}`, `ydentifi: refused (trace_id=${TRACE_ID})`);
    assert.equal(String(statusError(Status.NOT_FOUND, "")), "ydentifi: ");
    assert.equal(String(new sdk.ConfigurationError("serverAddr was given an empty address")), "ydentifi: serverAddr was given an empty address");
  });

  test("SDK-ERR-016: an Unavailable status with no reason carries the hint at a failed handshake in its text only", () => {
    const hint =
      "; if the server is reachable, the TLS handshake may have failed: " +
      "check the CA bundle, the server name and the client certificate";
    const refused = statusError(Status.UNAVAILABLE, "connection refused");
    assert.equal(refused.message, "connection refused");
    assert.equal(String(refused), `ydentifi: connection refused${hint}`);
    const withReason = statusError(Status.UNAVAILABLE, "refused", trailers(14, any(ERROR_DETAIL, detail(100))));
    assert.equal(withReason.message, "refused");
    assert.equal(String(withReason), `ydentifi: refused (trace_id=${TRACE_ID})`);
    const traced = ErrorDetail.encode({ reason: 0, traceId: TRACE_ID, field: "", subject: "", autoExpiresAtUnixMs: 0n }).finish();
    assert.equal(
      String(statusError(Status.UNAVAILABLE, "refused", trailers(14, any(ERROR_DETAIL, traced)))),
      `ydentifi: refused${hint} (trace_id=${TRACE_ID})`,
    );
    assert.equal(String(statusError(Status.INTERNAL, "connection refused")), "ydentifi: connection refused");
    assert.equal(String(closedError()), "ydentifi: the client is closed");
  });

  test("SDK-047: a stream reset for too many pings, which grpc-js gives as RESOURCE_EXHAUSTED, is an UnavailableError", () => {
    const cause = new Error("the stream reset");
    const err = statusError(Status.RESOURCE_EXHAUSTED, CALM_RESET_TEXT, new Metadata(), cause);
    assert.equal(err.constructor, sdk.UnavailableError);
    assert.equal(err.code, Status.UNAVAILABLE);
    assert.equal(err.reason, sdk.ErrorReason.UNSPECIFIED);
    assert.equal(err.message, CALM_RESET_TEXT);
    assert.match(String(err), /^ydentifi: Bandwidth exhausted or memory limit exceeded; if the server is reachable, the TLS handshake/);
    assert.equal(err.cause, cause);
    assert.equal(statusError(Status.RESOURCE_EXHAUSTED, CALM_RESET_TEXT).constructor, sdk.UnavailableError);
  });

  test("SDK-047: a RESOURCE_EXHAUSTED with an ErrorDetail or another text stays a ResourceExhaustedError", () => {
    const withDetail = statusError(
      Status.RESOURCE_EXHAUSTED,
      CALM_RESET_TEXT,
      detailsTrailer(rpcStatus(8, CALM_RESET_TEXT, any(ERROR_DETAIL, detail(120)))),
    );
    assert.equal(withDetail.constructor, sdk.ResourceExhaustedError);
    assert.equal(withDetail.code, Status.RESOURCE_EXHAUSTED);
    assert.equal(withDetail.message, CALM_RESET_TEXT);
    const tooLarge = statusError(Status.RESOURCE_EXHAUSTED, "grpc: received message larger than max (70000 vs. 65536)");
    assert.equal(tooLarge.constructor, sdk.ResourceExhaustedError);
    assert.equal(tooLarge.code, Status.RESOURCE_EXHAUSTED);
    assert.equal(statusError(Status.UNAVAILABLE, CALM_RESET_TEXT).constructor, sdk.UnavailableError);
    assert.equal(statusError(Status.INTERNAL, CALM_RESET_TEXT).constructor, sdk.InternalError);
  });

  test("SDK-047: the installed grpc-js gives a stream reset with ENHANCE_YOUR_CALM the code and text the client reads", () => {
    const file = join(dirname(createRequire(import.meta.url).resolve("@grpc/grpc-js")), "subchannel-call.js");
    const source = readFileSync(file, "utf8");
    const mapping = new RegExp(
      String.raw`case http2\.constants\.NGHTTP2_ENHANCE_YOUR_CALM:\s*` +
        String.raw`code = constants_1\.Status\.RESOURCE_EXHAUSTED;\s*` +
        String.raw`details = '([^']*)';`,
    );
    const reset = mapping.exec(source);
    assert.ok(reset !== null, `${file} no longer maps ENHANCE_YOUR_CALM to RESOURCE_EXHAUSTED as the client expects`);
    assert.equal(reset[1], CALM_RESET_TEXT);
  });
});

describe("the errors the client makes", () => {
  test("SDK-070: a closed client and a passed deadline are status errors of their codes", () => {
    const closed = closedError();
    assert.ok(closed instanceof sdk.CancelledError);
    assert.equal(closed.code, Status.CANCELLED);
    assert.equal(closed.message, "the client is closed");
    const late = deadlineError();
    assert.ok(late instanceof sdk.DeadlineExceededError);
    assert.equal(late.code, Status.DEADLINE_EXCEEDED);
    assert.equal(late.cause, undefined);
    const reset = new Error("1 CANCELLED: Call cancelled");
    assert.equal(deadlineError(reset).cause, reset);
  });

  test("an aborted signal is a deadline when its reason is a timeout, and a cancellation otherwise", () => {
    const timeout = new DOMException("timed out", "TimeoutError");
    const timedOut = abortError(AbortSignal.abort(timeout));
    assert.ok(timedOut instanceof sdk.DeadlineExceededError);
    assert.equal(timedOut.code, Status.DEADLINE_EXCEEDED);
    assert.equal(timedOut.cause, timeout);
    const reason = new Error("the user left");
    const cancelled = abortError(AbortSignal.abort(reason));
    assert.ok(cancelled instanceof sdk.CancelledError);
    assert.equal(cancelled.code, Status.CANCELLED);
    assert.equal(cancelled.message, "the call was cancelled by its signal");
    assert.equal(cancelled.cause, reason);
    assert.ok(abortError(AbortSignal.abort()) instanceof sdk.CancelledError);
  });

  test("a local refusal has no code and no reason", () => {
    for (const err of [
      new sdk.ConfigurationError("x"),
      new sdk.MalformedResponseError("x"),
      new sdk.InvalidArgumentError("x"),
      new sdk.MalformedOfflineAnswerError("x"),
    ]) {
      assert.equal(err.code, undefined);
      assert.equal(err.reason, sdk.ErrorReason.UNSPECIFIED);
      assert.ok(err instanceof sdk.YdentifiError);
    }
    assert.ok(new sdk.MalformedOfflineAnswerError("x") instanceof sdk.InvalidArgumentError);
  });

  test("SDK-070: every kind of the language-neutral list has its class", () => {
    const kinds = [
      "NotFound", "AlreadyExists", "Unauthenticated", "PermissionDenied", "ResourceExhausted", "ChallengeTooSoon",
      "FailedPrecondition", "DeviceLimitReached", "TOTPLocked", "InvalidArgument", "Unavailable", "Aborted",
      "DeadlineExceeded", "Cancelled", "Internal", "Unimplemented", "MalformedResponse", "MalformedOfflineAnswer",
      "Configuration",
    ];
    const exported = sdk as unknown as Record<string, unknown>;
    for (const kind of kinds) {
      const cls = exported[`${kind}Error`] as (new (message: string) => Error) | undefined;
      assert.ok(cls !== undefined, `${kind}Error is not exported`);
      const err = new cls("x");
      assert.ok(err instanceof sdk.YdentifiError);
      assert.equal(err.name, `${kind}Error`);
    }
  });
});
