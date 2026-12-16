// The read of the certificate files, without a connection: which pair the
// next channel presents, when no new channel is made, and which refusals are
// warned of, as process warnings or to the logger given.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, describe, test } from "node:test";

import type { Logger } from "../../src/config.js";
import { CertificateFiles } from "../../src/renewal.js";
import { parseCaBundle, parseIdentity } from "../../src/tls.js";
import { type Issued, makeCa, makeCertificate } from "../support/certs.js";

const ca = makeCa();
const rp = makeCertificate({ commonName: "rp" }, ca);

/**
 * Certificate files holding a pair, the shared one unless another is given,
 * and their reader, whose pair in use is that pair and whose logger is the
 * one given; with the process warnings of the type `YdentifiWarning` emitted
 * while the test runs.
 */
function setUp(t: TestContext, { pair = rp, logger }: { pair?: Issued; logger?: Logger } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "ydentifi-renewal-"));
  const certPath = join(dir, "rp.crt");
  const keyPath = join(dir, "rp.key");
  writeFileSync(certPath, pair.cert);
  writeFileSync(keyPath, pair.key);
  const warnings: string[] = [];
  const onWarning = (warning: Error) => {
    if (warning.name === "YdentifiWarning") {
      warnings.push(warning.message);
    }
  };
  process.on("warning", onWarning);
  t.after(() => {
    process.off("warning", onWarning);
    rmSync(dir, { recursive: true, force: true });
  });
  const files = new CertificateFiles(
    { certPath, keyPath },
    parseIdentity(pair.cert, pair.key),
    parseCaBundle(ca.cert),
    logger,
  );
  /**
   * Reports whether a valid pair is the pair in use: written to the files in
   * place of what they hold, it makes no new channel. The files are left
   * holding it, and it is the pair in use afterwards.
   */
  const inUse = async (valid: Issued): Promise<boolean> => {
    rmSync(certPath, { force: true });
    rmSync(keyPath, { force: true });
    writeFileSync(certPath, valid.cert);
    writeFileSync(keyPath, valid.key);
    return (await files.read()) === undefined;
  };
  return { dir, certPath, keyPath, warnings, files, inUse };
}

/** Lets the process warnings emitted so far reach their listeners. */
function warningsDelivered(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

describe("the certificate files", () => {
  test("the files as they were make no new channel", async (t) => {
    const { files, warnings, inUse } = setUp(t);
    assert.equal(await files.read(), undefined);
    assert.ok(await inUse(rp), "the pair in use is the one read at construction");
    await warningsDelivered();
    assert.deepEqual(warnings, []);
  });

  test("SDK-033: the same certificate in another encoding makes no new channel", async (t) => {
    const { files, certPath, warnings, inUse } = setUp(t);
    writeFileSync(certPath, rp.cert.replaceAll("\n", "\r\n"));
    assert.equal(await files.read(), undefined);
    assert.ok(await inUse(rp), "the pair in use is the one read at construction");
    await warningsDelivered();
    assert.deepEqual(warnings, []);
  });

  test("SDK-030: a renewed pair is presented by the next channel, and only that one", async (t) => {
    const { files, certPath, keyPath, warnings, inUse } = setUp(t);
    const renewed = makeCertificate({ commonName: "rp" }, ca);
    writeFileSync(certPath, renewed.cert);
    writeFileSync(keyPath, renewed.key);
    assert.notEqual(await files.read(), undefined, "the renewed pair makes a new channel");
    assert.ok(await inUse(renewed), "the new channel presents the renewed pair");
    assert.equal(await files.read(), undefined, "a second read of the same pair makes no new channel");
    await warningsDelivered();
    assert.deepEqual(warnings, []);
  });

  test("SDK-032: a half-written pair, its certificate written first, is refused once, and used once its key is written", async (t) => {
    const { files, certPath, keyPath, warnings, dir, inUse } = setUp(t);
    const renewed = makeCertificate({ commonName: "rp" }, ca);
    writeFileSync(certPath, renewed.cert);
    assert.equal(await files.read(), undefined);
    assert.equal(await files.read(), undefined);
    await warningsDelivered();
    assert.equal(warnings.length, 1, warnings.join("\n"));
    assert.equal(
      warnings[0],
      "certificate files rp.crt and rp.key not used; the certificate in use is presented again: the key is not the certificate's",
    );
    assert.ok(!(warnings[0] ?? "").includes(dir));

    writeFileSync(keyPath, renewed.key);
    assert.notEqual(await files.read(), undefined, "the half-written pair is used once both files match: the pair in use was kept");
    assert.ok(await inUse(renewed), "the pair in use is the renewed one");
    assert.equal(await files.read(), undefined, "a second read of the same pair makes no new channel");
    await warningsDelivered();
    assert.equal(warnings.length, 1);
  });

  test("SDK-032: a half-written pair, its key written first, is refused once, and used once its certificate is written", async (t) => {
    const { files, certPath, keyPath, warnings, inUse } = setUp(t);
    const renewed = makeCertificate({ commonName: "rp" }, ca);
    writeFileSync(keyPath, renewed.key);
    assert.equal(await files.read(), undefined);
    assert.equal(await files.read(), undefined);
    await warningsDelivered();
    assert.equal(warnings.length, 1, warnings.join("\n"));
    assert.match(warnings[0] ?? "", /: the key is not the certificate's$/);

    writeFileSync(certPath, renewed.cert);
    assert.notEqual(await files.read(), undefined, "the pair is used once both files match: the pair in use was kept");
    assert.ok(await inUse(renewed), "the pair in use is the renewed one");
    await warningsDelivered();
    assert.equal(warnings.length, 1);
  });

  test("SDK-032: a certificate that does not parse is refused once, by base name", async (t) => {
    const { files, certPath, warnings, dir, inUse } = setUp(t);
    writeFileSync(certPath, "not a pem");
    assert.equal(await files.read(), undefined);
    assert.equal(await files.read(), undefined);
    assert.ok(await inUse(rp), "the pair in use is kept");
    await warningsDelivered();
    assert.equal(warnings.length, 1, warnings.join("\n"));
    assert.ok(!(warnings[0] ?? "").includes(dir));
    assert.match(warnings[0] ?? "", /rp\.crt/);
  });

  test("SDK-032: a key that does not parse is refused once, beside the certificate in use", async (t) => {
    const { files, keyPath, warnings, inUse } = setUp(t);
    writeFileSync(keyPath, "not a key");
    assert.equal(await files.read(), undefined);
    assert.equal(await files.read(), undefined);
    assert.ok(await inUse(rp), "the pair in use is kept");
    await warningsDelivered();
    assert.equal(warnings.length, 1, warnings.join("\n"));
    assert.match(warnings[0] ?? "", /: parse the key: /);
  });

  test("SDK-032: a key that is not the certificate's is refused once", async (t) => {
    const { files, certPath, keyPath, warnings, inUse } = setUp(t);
    const renewed = makeCertificate({ commonName: "rp" }, ca);
    writeFileSync(certPath, renewed.cert);
    writeFileSync(keyPath, makeCertificate({ commonName: "rp" }, ca).key);
    assert.equal(await files.read(), undefined);
    assert.equal(await files.read(), undefined);
    assert.ok(await inUse(rp), "the pair in use is kept");
    await warningsDelivered();
    assert.equal(warnings.length, 1, warnings.join("\n"));
    assert.match(warnings[0] ?? "", /the key is not the certificate's/);
  });

  test("SDK-032: a certificate file that is a FIFO is refused once, without being opened", async (t) => {
    const { files, certPath, warnings, inUse } = setUp(t);
    rmSync(certPath);
    // A FIFO's open waits for a writer: a read that returns shows it was not opened.
    assert.equal(spawnSync("mkfifo", [certPath]).status, 0, "mkfifo is needed for this case");
    assert.equal(await files.read(), undefined);
    assert.equal(await files.read(), undefined);
    assert.ok(await inUse(rp), "the pair in use is kept");
    await warningsDelivered();
    assert.equal(warnings.length, 1, warnings.join("\n"));
    assert.match(warnings[0] ?? "", /read rp\.crt: not a regular file$/);
  });

  test("SDK-032: a certificate file that cannot be read is refused once", async (t) => {
    const { files, certPath, warnings, inUse } = setUp(t);
    chmodSync(certPath, 0o000);
    assert.throws(
      () => readFileSync(certPath),
      "this case cannot be checked as a user that reads every file, such as root",
    );
    assert.equal(await files.read(), undefined);
    assert.equal(await files.read(), undefined);
    assert.ok(await inUse(rp), "the pair in use is kept");
    await warningsDelivered();
    assert.equal(warnings.length, 1, warnings.join("\n"));
    assert.match(warnings[0] ?? "", /read rp\.crt: permission denied$/);
  });

  test("SDK-032: a pair outside its dates, and a file that cannot be read, are refused by base name", async (t) => {
    const { files, certPath, keyPath, warnings, dir, inUse } = setUp(t);
    const past = makeCertificate(
      { commonName: "rp", notBefore: new Date(Date.now() - 7_200_000), notAfter: new Date(Date.now() - 3_600_000) },
      ca,
    );
    writeFileSync(certPath, past.cert);
    writeFileSync(keyPath, past.key);
    assert.equal(await files.read(), undefined);
    rmSync(certPath);
    assert.equal(await files.read(), undefined);
    assert.ok(await inUse(rp), "the pair in use is kept");
    await warningsDelivered();
    assert.equal(warnings.length, 2, warnings.join("\n"));
    assert.match(warnings[0] ?? "", /: rp\.crt expired at /);
    assert.match(warnings[1] ?? "", /: read rp\.crt: no such file or directory$/);
    assert.ok(warnings.every((w) => !w.includes(dir)));
  });

  test("SDK-032: the pair in use, outside its dates in the files, is refused once; a pair accepted clears the record", async (t) => {
    const past = makeCertificate(
      { commonName: "rp", notBefore: new Date(Date.now() - 7_200_000), notAfter: new Date(Date.now() - 3_600_000) },
      ca,
    );
    // The constructor's read does not check the dates of the pair it reads.
    const { files, certPath, keyPath, warnings } = setUp(t, { pair: past });
    assert.equal(await files.read(), undefined);
    assert.equal(await files.read(), undefined);
    await warningsDelivered();
    assert.equal(warnings.length, 1, warnings.join("\n"));
    assert.match(warnings[0] ?? "", /: rp\.crt expired at /);

    writeFileSync(certPath, rp.cert);
    writeFileSync(keyPath, rp.key);
    assert.notEqual(await files.read(), undefined, "a valid pair is accepted: the pair in use was kept");
    writeFileSync(certPath, past.cert);
    writeFileSync(keyPath, past.key);
    assert.equal(await files.read(), undefined);
    await warningsDelivered();
    assert.equal(warnings.length, 2, `the problem that returns after a pair accepted is warned of again: ${warnings.join("\n")}`);
    assert.match(warnings[1] ?? "", /: rp\.crt expired at /);
  });
});

describe("the logger of the certificate files", () => {
  test("SDK-CFG-015: a refusal is written to the logger given, once, and not as a process warning", async (t) => {
    const logged: string[] = [];
    const { files, certPath, warnings } = setUp(t, { logger: { warn: (message: string) => logged.push(message) } });
    writeFileSync(certPath, "not a pem");
    assert.equal(await files.read(), undefined);
    assert.equal(await files.read(), undefined);
    await warningsDelivered();
    assert.equal(logged.length, 1, logged.join("\n"));
    assert.match(logged[0] ?? "", /^certificate files rp\.crt and rp\.key not used; /);
    assert.deepEqual(warnings, []);
  });

  test("SDK-CFG-015: a logger that throws does not make the read reject", async (t) => {
    const logger = {
      warn: () => {
        throw new Error("the logger failed");
      },
    };
    const { files, certPath, inUse } = setUp(t, { logger });
    writeFileSync(certPath, "not a pem");
    assert.equal(await files.read(), undefined);
    assert.ok(await inUse(rp), "the pair in use is kept");
  });
});
