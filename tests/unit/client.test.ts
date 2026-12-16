// The client's own behaviour, which needs no server and opens no socket:
// refusals made before a call is sent, the settings of a call, the wait
// before a call starts, what ended a call that grpc-js ended, the read of the
// certificate files before a call, and the authority of a call.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";

import { Metadata, type ServiceError, status as Status } from "@grpc/grpc-js";

import { authority, callEnd, callError, callSettings, untilStart } from "../../src/client.js";
import { resolveConfig } from "../../src/config.js";
import { CertificateFiles } from "../../src/renewal.js";
import {
  CancelledError,
  Client,
  type ClientOptions,
  ConfigurationError,
  DeadlineExceededError,
  ErrorReason,
  InvalidArgumentError,
  YdentifiError,
} from "../../src/index.js";
import { makeCa, makeCertificate } from "../support/certs.js";

const ca = makeCa();
const rp = makeCertificate({ commonName: "rp" }, ca);
const OPAQUE_ID = "0".repeat(64);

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

describe("a call that cannot start", () => {
  test("a call after close is cancelled at once, and a second close does nothing", async () => {
    const c = client();
    c.close();
    c.close();
    const { err, ms } = await rejection(c.getUser(OPAQUE_ID));
    assert.ok(err instanceof CancelledError);
    assert.equal(err.code, 1);
    assert.equal(err.message, "the client is closed");
    assert.ok(ms < 100, `${ms} ms`);
    assert.ok((await rejection(c.createUser())).err instanceof CancelledError);
  });

  test("a deadline already passed ends the call at once", async () => {
    const c = client();
    try {
      for (const options of [{ deadline: new Date(Date.now() - 1) }, { timeout: 0 }]) {
        const { err, ms } = await rejection(c.getUser(OPAQUE_ID, options));
        assert.ok(err instanceof DeadlineExceededError, err.name);
        assert.equal(err.code, 4);
        assert.ok(ms < 100, `${ms} ms`);
      }
    } finally {
      c.close();
    }
  });

  test("a signal already aborted cancels the call at once, or ends it as a deadline on a timeout", async () => {
    const c = client();
    try {
      const reason = new Error("the user left");
      const cancelled = await rejection(c.getUser(OPAQUE_ID, { signal: AbortSignal.abort(reason) }));
      assert.ok(cancelled.err instanceof CancelledError);
      assert.equal(cancelled.err.cause, reason);
      assert.ok(cancelled.ms < 100);
      const timeout = AbortSignal.abort(new DOMException("timed out", "TimeoutError"));
      assert.ok((await rejection(c.createUser({ signal: timeout }))).err instanceof DeadlineExceededError);
    } finally {
      c.close();
    }
  });

  test("SDK-060: text with no UTF-8 encoding is refused before anything is sent", async () => {
    const c = client();
    try {
      const { err, ms } = await rejection(c.getUser("\ud800"));
      assert.ok(err instanceof InvalidArgumentError);
      assert.equal(err.code, undefined);
      assert.equal(err.reason, ErrorReason.UNSPECIFIED);
      assert.equal(err.field, undefined);
      assert.ok(ms < 100);
      assert.ok((await rejection(c.getUser(42 as unknown as string))).err instanceof InvalidArgumentError);
    } finally {
      c.close();
    }
  });

  test("call settings of the wrong kind are refused before anything is sent", async () => {
    const c = client();
    try {
      const bad: unknown[] = [
        { timeout: -1 },
        { timeout: Number.NaN },
        { timeout: "5" },
        { deadline: new Date(Number.NaN) },
        { deadline: Date.now() },
        { signal: {} },
        { signal: new AbortController() },
        "fast",
      ];
      for (const options of bad) {
        const { err } = await rejection(c.createUser(options as never));
        assert.ok(err instanceof InvalidArgumentError, `${JSON.stringify(options)}: ${err.name}`);
        assert.equal(err.code, undefined);
      }
    } finally {
      c.close();
    }
  });

  test("null call settings are settings not given", async () => {
    // A client timeout of 0 ends each call before it is sent, so that what is
    // read is which timeout the call has.
    const c = client({ timeout: 0 });
    try {
      for (const options of [null, undefined, {}, { deadline: null, signal: null }]) {
        assert.ok((await rejection(c.getUser(OPAQUE_ID, options))).err instanceof DeadlineExceededError);
      }
    } finally {
      c.close();
    }
  });
});

describe("the settings of a call", () => {
  test("the deadline is the earlier of the deadline and the timeout, or else the client's timeout", () => {
    const now = Date.now();
    const at = (deadline: number | undefined) => (deadline === undefined ? undefined : Math.round((deadline - now) / 1000));
    assert.equal(at(callSettings({}, 30_000).deadline), 30);
    assert.equal(at(callSettings(null, 30_000).deadline), 30);
    assert.equal(callSettings({}, null).deadline, undefined);
    assert.equal(at(callSettings({ timeout: 5_000 }, 30_000).deadline), 5);
    assert.equal(callSettings({ timeout: null }, 30_000).deadline, undefined);
    assert.equal(at(callSettings({ deadline: new Date(now + 60_000) }, 30_000).deadline), 60);
    assert.equal(at(callSettings({ deadline: new Date(now + 60_000), timeout: 5_000 }, 30_000).deadline), 5);
    assert.equal(at(callSettings({ deadline: new Date(now + 5_000), timeout: 60_000 }, 30_000).deadline), 5);
    assert.equal(callSettings({ timeout: 1e300 }, 30_000).deadline, undefined);
    const signal = new AbortController().signal;
    assert.equal(callSettings({ signal }, 30_000).signal, signal);
  });

  test("a timeout that is not a finite number is refused: null alone sets no limit", () => {
    for (const timeout of [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN]) {
      assert.throws(
        () => callSettings({ timeout }, 30_000),
        (err: Error) =>
          err instanceof InvalidArgumentError && err.code === undefined && err.message === "timeout is not a number of milliseconds, 0 or more",
        String(timeout),
      );
    }
    assert.equal(callSettings({ timeout: null }, 30_000).deadline, undefined);
  });

  test("a timeout ends no earlier than its length after the call starts, the part of a millisecond Date.now() drops included, and a timeout of 0 has passed when the call starts", () => {
    for (const [options, clientTimeout, length] of [
      [{ timeout: 2_000 }, null, 2_000],
      [{}, 30_000, 30_000],
    ] as const) {
      const before = Date.now();
      const { deadline } = callSettings(options, clientTimeout);
      const after = Date.now();
      assert.ok(
        deadline !== undefined && deadline >= before + length + 1 && deadline <= after + length + 1,
        `deadline ${deadline}, between ${before + length + 1} and ${after + length + 1} expected`,
      );
    }
    for (const [options, clientTimeout] of [
      [{ timeout: 0 }, null],
      [{}, 0],
    ] as const) {
      const { deadline } = callSettings(options, clientTimeout);
      assert.ok(deadline !== undefined && deadline <= Date.now(), `deadline ${deadline}, passed expected`);
    }
  });
});

describe("the wait before a call starts", () => {
  /** A promise that never settles, as a read of the certificate files that hangs. */
  const held = () => new Promise<never>(() => {});

  test("ends at the call's deadline with a DeadlineExceededError", async () => {
    const started = performance.now();
    const { err } = await rejection(untilStart(held(), Date.now() + 100, undefined, new AbortController().signal));
    const ms = performance.now() - started;
    assert.ok(err instanceof DeadlineExceededError, err.name);
    assert.equal(err.code, 4);
    assert.ok(ms >= 90 && ms < 1000, `${ms} ms`);
  });

  test("ends on the call's signal", async () => {
    const controller = new AbortController();
    const wait = untilStart(held(), undefined, controller.signal, new AbortController().signal);
    setTimeout(() => controller.abort(), 20);
    assert.ok((await rejection(wait)).err instanceof CancelledError);
    const timedOut = untilStart(held(), undefined, AbortSignal.timeout(20), new AbortController().signal);
    assert.ok((await rejection(timedOut)).err instanceof DeadlineExceededError);
    const aborted = untilStart(held(), undefined, AbortSignal.abort(), new AbortController().signal);
    assert.ok((await rejection(aborted)).err instanceof CancelledError);
  });

  test("ends on the client's close with a CancelledError", async () => {
    const closing = new AbortController();
    const wait = untilStart(held(), undefined, undefined, closing.signal);
    setTimeout(() => closing.abort(), 20);
    const { err } = await rejection(wait);
    assert.ok(err instanceof CancelledError);
    assert.equal(err.message, "the client is closed");
    const closed = new AbortController();
    closed.abort();
    assert.ok((await rejection(untilStart(held(), undefined, undefined, closed.signal))).err instanceof CancelledError);
  });

  test("passes on what the work gives, and sets no timer for a deadline a timer cannot hold", async () => {
    const closing = new AbortController().signal;
    assert.equal(await untilStart(Promise.resolve(7), Date.now() + 60_000, undefined, closing), 7);
    const far = Date.now() + 30 * 24 * 60 * 60 * 1000;
    assert.equal(await untilStart(new Promise((resolve) => setTimeout(() => resolve(8), 20)), far, undefined, closing), 8);
    await assert.rejects(untilStart(Promise.reject(new Error("read failed")), undefined, undefined, closing), {
      message: "read failed",
    });
  });
});

describe("what ended a call that grpc-js ended", () => {
  const open = () => new AbortController().signal;
  const passed = () => Date.now() - 1;
  const closed = () => AbortSignal.abort();

  test("SDK-045: a cancellation once the deadline has passed, with neither close nor signal behind it, is the deadline", () => {
    assert.equal(callEnd(Status.CANCELLED, passed(), undefined, open()), "deadline");
    assert.equal(callEnd(Status.CANCELLED, Date.now(), new AbortController().signal, open()), "deadline");
  });

  test("SDK-045: a cancellation before the deadline, or with no deadline, stays a cancellation", () => {
    for (const deadline of [Date.now() + 60_000, undefined]) {
      assert.equal(callEnd(Status.CANCELLED, deadline, undefined, open()), "status", String(deadline));
    }
  });

  test("SDK-045: the client's close, and then the signal, come before the deadline", () => {
    assert.equal(callEnd(Status.CANCELLED, passed(), AbortSignal.abort(), closed()), "close");
    assert.equal(callEnd(Status.CANCELLED, passed(), AbortSignal.abort(), open()), "signal");
    const timedOut = AbortSignal.abort(new DOMException("timed out", "TimeoutError"));
    assert.equal(callEnd(Status.CANCELLED, undefined, timedOut, open()), "signal");
  });

  test("SDK-045: the error of a cancellation once the deadline has passed is a DeadlineExceededError, whose cause is the cancellation", () => {
    const cancelled: ServiceError = Object.assign(new Error("1 CANCELLED: Cancelled on client"), {
      code: Status.CANCELLED,
      details: "Cancelled on client",
      metadata: new Metadata(),
    });
    const err = callError(cancelled, passed(), undefined, open());
    assert.ok(err instanceof DeadlineExceededError, String(err));
    assert.equal(err.code, Status.DEADLINE_EXCEEDED);
    assert.equal(err.cause, cancelled);
  });

  test("a status other than a cancellation keeps its class, also once the deadline has passed", () => {
    assert.equal(callEnd(Status.DEADLINE_EXCEEDED, passed(), undefined, open()), "status");
    assert.equal(callEnd(Status.UNAVAILABLE, passed(), undefined, closed()), "status");
  });
});

describe("the read of the certificate files before a call", () => {
  test("SDK-REN-001: the files are read before a call at most once in 60 seconds, the constructor's read first", async (t) => {
    // The client's clock is held, and moved by the test. Each call is
    // cancelled by its signal before it is sent, so that no connection is
    // made; the read before it starts all the same.
    let now = 1_000_000;
    t.mock.method(performance, "now", () => now);
    const reads = t.mock.method(CertificateFiles.prototype, "read");
    const dir = mkdtempSync(join(tmpdir(), "ydentifi-client-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const certPath = join(dir, "rp.crt");
    const keyPath = join(dir, "rp.key");
    writeFileSync(certPath, rp.cert);
    writeFileSync(keyPath, rp.key);
    const c = new Client({ serverAddr: "127.0.0.1:1", serverName: "localhost", certPath, keyPath, caPem: ca.cert });

    /** Starts a call, cancels it before it is sent, waits for any read it started, and reports whether it read the files. */
    const callReads = async (): Promise<boolean> => {
      const before = reads.mock.callCount();
      const controller = new AbortController();
      const call = c.getUser(OPAQUE_ID, { signal: controller.signal });
      controller.abort();
      await assert.rejects(call, CancelledError);
      await Promise.all(reads.mock.calls.map((read) => read.result));
      await new Promise<void>((resolve) => setImmediate(resolve));
      return reads.mock.callCount() > before;
    };

    try {
      now += 59_999;
      assert.equal(await callReads(), false, "a read less than 60 seconds after the constructor's");
      now += 1;
      assert.equal(await callReads(), true, "no read 60 seconds after the constructor's");
      assert.equal(await callReads(), false, "a second read in the same 60 seconds");
      now += 59_999;
      assert.equal(await callReads(), false, "a read less than 60 seconds after the read before");
      now += 1;
      assert.equal(await callReads(), true, "no read 60 seconds after the read before");
    } finally {
      c.close();
    }
  });
});

describe("the authority of a call", () => {
  test("SDK-ADR-007: the authority is the verification name as it is, without a port, and an IPv6 address in brackets", () => {
    const cases: [string, string][] = [
      ["auth.example.com", "auth.example.com"],
      ["Auth.Example.COM.", "Auth.Example.COM."],
      ["127.0.0.1", "127.0.0.1"],
      ["::1", "[::1]"],
      ["[::1]", "[::1]"],
      ["2001:db8::1", "[2001:db8::1]"],
      ["::ffff:127.0.0.1", "[::ffff:127.0.0.1]"],
    ];
    for (const [name, want] of cases) {
      assert.equal(authority(name), want, name);
    }
  });
});

describe("the constructor's options", () => {
  test("null options and null settings are not given, and options that are not an object are refused", () => {
    assert.throws(() => resolveConfig(null, {}), { name: "ConfigurationError", message: /a server address is required/ });
    assert.throws(() => new Client("auth.example.com" as never), ConfigurationError);
    const c = client({ userAgent: null, keepalive: null, caPath: null, certPath: null, keyPath: null });
    c.close();
  });
});
