import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { optionalTime, requiredTime, toUser } from "../../src/convert.js";
import { MalformedResponseError } from "../../src/errors.js";
import { ErrorReason as WireErrorReason } from "../../src/proto/protos/identity/errors.js";
import { UserStatus as WireUserStatus } from "../../src/proto/protos/identity/identity.js";
import { ErrorReason, UserStatus, errorReasonNames, userStatusNames } from "../../src/types.js";

describe("times", () => {
  test("SDK-073: an RFC 3339 time is read as UTC, to the millisecond", () => {
    assert.equal(requiredTime("t", "2026-12-06T10:00:00Z").toISOString(), "2026-12-06T10:00:00.000Z");
    assert.equal(requiredTime("t", "2026-12-06T10:00:00.123456789Z").toISOString(), "2026-12-06T10:00:00.123Z");
    assert.equal(requiredTime("t", "2026-12-06T10:00:00.5+01:30").toISOString(), "2026-12-06T08:30:00.500Z");
    assert.equal(requiredTime("t", "2026-12-06T23:30:00-01:00").toISOString(), "2026-12-07T00:30:00.000Z");
    assert.equal(requiredTime("t", "2024-02-29T00:00:00Z").toISOString(), "2024-02-29T00:00:00.000Z");
    assert.equal(requiredTime("t", "0050-01-01T00:00:00Z").getUTCFullYear(), 50);
  });

  test("SDK-075: a string that is not an RFC 3339 time is malformed, naming the field", () => {
    const forms = [
      "yesterday",
      "2026-12-06",
      "2026-12-06T10:00:00",
      "20261206T100000Z",
      "2026-12-06 10:00:00Z",
      "2026-12-06T10:00:00+0100",
      "2026-12-06t10:00:00Z",
      "2026-12-06T10:00:00z",
      "2026-12-06T10:00Z",
      "2026-02-30T00:00:00Z",
      "2025-02-29T00:00:00Z",
      "2026-13-01T00:00:00Z",
      "2026-12-06T24:00:00Z",
      "2026-12-06T10:60:00Z",
      "2026-12-06T10:00:60Z",
      "2026-12-06T10:00:00.Z",
      "2026-12-06T10:00:00+24:00",
      " 2026-12-06T10:00:00Z",
    ];
    for (const text of forms) {
      assert.throws(
        () => requiredTime("created_at", text),
        (err: Error) => err instanceof MalformedResponseError && err.message.startsWith("created_at: ") && err.code === undefined,
        text,
      );
    }
  });

  test("a date is a day of the Gregorian calendar, and an offset has at most 23 hours and 59 minutes", () => {
    const lastDays = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    for (const [i, last] of lastDays.entries()) {
      const month = String(i + 1).padStart(2, "0");
      assert.equal(requiredTime("t", `2026-${month}-${last}T00:00:00Z`).toISOString(), `2026-${month}-${last}T00:00:00.000Z`);
      assert.throws(() => requiredTime("t", `2026-${month}-${last + 1}T00:00:00Z`), MalformedResponseError, `2026-${month}-${last + 1}`);
      assert.throws(() => requiredTime("t", `2026-${month}-00T00:00:00Z`), MalformedResponseError, `2026-${month}-00`);
    }
    for (const leap of ["2024", "2000", "1600"]) {
      assert.equal(requiredTime("t", `${leap}-02-29T00:00:00Z`).toISOString(), `${leap}-02-29T00:00:00.000Z`);
    }
    for (const common of ["2025", "2026", "1900", "2100"]) {
      assert.throws(() => requiredTime("t", `${common}-02-29T00:00:00Z`), MalformedResponseError, `${common}-02-29`);
    }
    for (const text of ["2026-00-01T00:00:00Z", "2026-13-01T00:00:00Z", "2026-01-32T00:00:00Z", "2026-04-31T00:00:00Z"]) {
      assert.throws(() => requiredTime("t", text), MalformedResponseError, text);
    }
    assert.equal(requiredTime("t", "2026-12-06T10:00:00+23:59").toISOString(), "2026-12-05T10:01:00.000Z");
    assert.equal(requiredTime("t", "2026-12-06T10:00:00-23:59").toISOString(), "2026-12-07T09:59:00.000Z");
    for (const text of ["2026-12-06T10:00:00+00:60", "2026-12-06T10:00:00-01:60", "2026-12-06T10:00:00+24:00"]) {
      assert.throws(() => requiredTime("t", text), MalformedResponseError, text);
    }
  });

  test("SDK-075: an empty time is undefined where the server may leave it empty, and malformed where it always sends one", () => {
    assert.equal(optionalTime("last_activity_at", ""), undefined);
    assert.throws(() => requiredTime("created_at", ""), { name: "MalformedResponseError", message: "created_at is empty" });
  });

  test("SDK-073: a user is read with its status's name and its times", () => {
    const user = toUser({
      opaqueId: "a".repeat(64),
      status: 1,
      createdAt: "2026-12-06T10:00:00Z",
      lastAuthenticatedAt: "",
      lastActivityAt: "2026-12-06T11:00:00Z",
      totpLocked: false,
    });
    assert.deepEqual(user, {
      opaqueId: "a".repeat(64),
      status: UserStatus.ACTIVE,
      createdAt: new Date("2026-12-06T10:00:00Z"),
      lastAuthenticatedAt: undefined,
      lastActivityAt: new Date("2026-12-06T11:00:00Z"),
      totpLocked: false,
    });
    assert.throws(
      () =>
        toUser({ opaqueId: "a", status: 1, createdAt: "2026-12-06", lastAuthenticatedAt: "", lastActivityAt: "", totpLocked: false }),
      /created_at/,
    );
  });
});

describe("enum names", () => {
  /** The generated enum's values, by number. */
  function wireValues(wire: Record<string, string | number>): [number, string][] {
    return Object.entries(wire)
      .filter((entry): entry is [string, number] => typeof entry[1] === "number")
      .map(([name, value]) => [value, name]);
  }

  test("SDK-071: every value the protos define has its name, and a newer one is UNKNOWN_<n>", () => {
    for (const [value, wireName] of wireValues(WireUserStatus)) {
      assert.equal(userStatusNames.name(value), wireName.replace(/^USER_STATUS_/, ""));
    }
    for (const [value, wireName] of wireValues(WireErrorReason)) {
      assert.equal(errorReasonNames.name(value), wireName.replace(/^ERROR_REASON_/, ""));
    }
    assert.equal(userStatusNames.name(999), "UNKNOWN_999");
    assert.equal(errorReasonNames.name(999), "UNKNOWN_999");
    assert.equal(Object.keys(UserStatus).length, wireValues(WireUserStatus).length);
    assert.equal(Object.keys(ErrorReason).length, wireValues(WireErrorReason).length);
  });

  test("SDK-071: each name of an enum object is its own value", () => {
    for (const values of [UserStatus, ErrorReason]) {
      for (const [key, value] of Object.entries(values)) {
        assert.equal(key, value);
      }
    }
  });
});
