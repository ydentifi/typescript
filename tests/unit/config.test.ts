import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";

import {
  type ClientOptions,
  type Environment,
  DEFAULT_TIMEOUT,
  baseName,
  parseAddress,
  parsePort,
  readFileText,
  readFileTextAsync,
  resolveConfig,
} from "../../src/config.js";
import { ConfigurationError } from "../../src/errors.js";
import { VERSION } from "../../src/version.js";
import { makeCa, makeCertificate } from "../support/certs.js";

const ca = makeCa();
const rp = makeCertificate({ commonName: "rp" }, ca);
const other = makeCertificate({ commonName: "other" }, ca);

/** Options that configure a client from PEM alone. */
function pemOptions(extra: ClientOptions = {}): ClientOptions {
  return { serverAddr: "auth.example.com:443", certPem: rp.cert, keyPem: rp.key, caPem: ca.cert, ...extra };
}

/** A directory of files, removed by the test's end. */
function tempDir(t: { after: (fn: () => void) => void }): string {
  const dir = mkdtempSync(join(tmpdir(), "ydentifi-config-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function refusal(fn: () => unknown): ConfigurationError {
  try {
    fn();
  } catch (err) {
    assert.ok(err instanceof ConfigurationError, `not a ConfigurationError: ${String(err)}`);
    assert.equal(err.code, undefined);
    return err;
  }
  assert.fail("accepted, want a ConfigurationError");
}

describe("the server address", () => {
  test("SDK-010: an address is split into a host and a port, and names the verification name", () => {
    assert.deepEqual(parseAddress("Auth.Example.COM:0443", undefined), {
      host: "Auth.Example.COM",
      port: 443,
      verificationName: "auth.example.com",
    });
    assert.equal(parseAddress("auth.example.com", undefined).port, 443);
    assert.deepEqual(parseAddress("[fe80::1%eth0]:8443", "auth.example.com"), {
      host: "fe80::1%eth0",
      port: 8443,
      verificationName: "auth.example.com",
    });
    assert.equal(parseAddress("127.000.0.1:443", undefined).verificationName, "127.000.0.1");
    refusal(() => parseAddress("10.0.0.5", undefined));
    refusal(() => parseAddress("[fe80::1%]:443", "x"));
    refusal(() => parseAddress("auth.example.com\u0085:443", undefined));
    // An empty server name is no name: the verification name is the host's.
    assert.equal(parseAddress("Auth.Example.COM", "").verificationName, "auth.example.com");
    refusal(() => parseAddress("10.0.0.5", ""));
  });

  test("SDK-013: a port of ASCII digits from 1 to 65535 is accepted, any other refused", () => {
    const cases: [string, number | undefined][] = [
      ["1", 1],
      ["65535", 65535],
      ["0443", 443],
      ["044300", 44300],
      ["000000000443", 443],
      ["0", undefined],
      ["00000", undefined],
      ["65536", undefined],
      ["99999999999999999999", undefined],
      ["+443", undefined],
      ["-1", undefined],
      ["", undefined],
      ["٤٤٣", undefined],
    ];
    for (const [text, want] of cases) {
      assert.equal(parsePort(text), want, JSON.stringify(text));
    }
  });

  test("SDK-ADR-001: an address with a White_Space character is refused, and one with U+FEFF is a name", () => {
    for (const space of ["\u000b", "\u0085", "\u00a0", "\u1680", "\u2000", "\u200a", "\u2028", "\u2029", "\u202f", "\u205f", "\u3000"]) {
      refusal(() => parseAddress(`auth${space}.example.com:443`, undefined));
    }
    assert.equal(parseAddress("auth\ufeff.example.com:443", undefined).verificationName, "auth\ufeff.example.com");
  });

  test("SDK-ADR-002: a bracketed IPv6 address takes a zone of any characters", () => {
    assert.equal(parseAddress("[fe80::1%eth_0]:443", "auth.example.com").host, "fe80::1%eth_0");
    assert.equal(parseAddress("[fe80::1%a%b]:443", "auth.example.com").host, "fe80::1%a%b");
    refusal(() => parseAddress("[fe80::1%]:443", "auth.example.com"));
    refusal(() => parseAddress("[1.2.3.4%x]:443", "auth.example.com"));
  });

  test("SDK-ADR-002: the port is checked before the bracketed host and the empty host", () => {
    assert.match(refusal(() => parseAddress("[x]:0", "auth.example.com")).message, /has the port "0"/);
    assert.match(refusal(() => parseAddress(":0", "auth.example.com")).message, /has the port "0"/);
    assert.match(refusal(() => parseAddress("[x]:443", "auth.example.com")).message, /holds "x" in brackets/);
    assert.match(refusal(() => parseAddress(":443", "auth.example.com")).message, /names no host/);
    assert.match(refusal(() => parseAddress("[::1]:443:1", "auth.example.com")).message, /is not a host with an optional port/);
  });

  test("SDK-ADR-005: a host is lower-cased by the simple mapping, one character at a time", () => {
    assert.equal(parseAddress("\u0130.example:443", undefined).verificationName, "i.example");
    // A final capital sigma: its full mapping in context is U+03C2, its simple mapping U+03C3.
    assert.equal(parseAddress("\u03a3\u03a3:443", undefined).verificationName, "\u03c3\u03c3");
    assert.equal(parseAddress("AUTH.EXAMPLE.COM", undefined).verificationName, "auth.example.com");
  });

  test("SDK-ADR-008: an IP address with a name that is refused is refused by the name", () => {
    assert.match(
      refusal(() => parseAddress("127.0.0.1:443", "auth.example.com:443")).message,
      /the server name "auth\.example\.com:443" is not a DNS name or an IP address/,
    );
    assert.match(refusal(() => parseAddress("127.0.0.1:443", undefined)).message, /is an IP address; a server name is required/);
  });

  test("SDK-CFG-007: the server name is checked before any file is read", () => {
    const err = refusal(() =>
      resolveConfig(
        { serverAddr: "auth.example.com:443", serverName: "auth.example.com..", certPath: "/nonexistent/tenant-a/rp.crt", keyPath: "/nonexistent/tenant-a/rp.key" },
        {},
      ),
    );
    assert.match(err.message, /the server name "auth\.example\.com\.\." is not a DNS name or an IP address/);
  });

  test("SDK-016: the address makes a gRPC target of the dns scheme, never a local socket", () => {
    const unix = resolveConfig(pemOptions({ serverAddr: "unix:443" }), {});
    assert.equal(unix.target, "dns:///unix:443");
    assert.equal(unix.verificationName, "unix");
    assert.equal(resolveConfig(pemOptions({ serverAddr: "auth.example.com" }), {}).target, "dns:///auth.example.com:443");
    const v6 = resolveConfig(pemOptions({ serverAddr: "[::1]:50051", serverName: "localhost" }), {});
    assert.equal(v6.target, "dns:///[::1]:50051");
    assert.equal(v6.channelOptions["grpc.ssl_target_name_override"], "localhost");
  });
});

describe("the address as a client's option", () => {
  test("SDK-010: a bare host with no port is a client whose verification name is the host", () => {
    const config = resolveConfig(pemOptions({ serverAddr: "localhost" }), {});
    assert.equal(config.verificationName, "localhost");
    assert.equal(config.target, "dns:///localhost:443");
    const v6 = resolveConfig(pemOptions({ serverAddr: "[::1]:50051", serverName: "localhost" }), {});
    assert.equal(v6.target, "dns:///[::1]:50051");
    assert.equal(v6.channelOptions["grpc.ssl_target_name_override"], "localhost");
  });

  test("SDK-011: an address that is not a bare host and port is refused", () => {
    for (const serverAddr of ["dns:///localhost:443", "localhost:443/x", "::1:443", "[localhost]:443"]) {
      refusal(() => resolveConfig(pemOptions({ serverAddr }), {}));
    }
  });

  test("SDK-012: an address with no host is refused, with and without a verification name", () => {
    refusal(() => resolveConfig(pemOptions({ serverAddr: ":443" }), {}));
    refusal(() => resolveConfig(pemOptions({ serverAddr: ":443", serverName: "localhost" }), {}));
  });

  test("SDK-013: ports 1 and 65535 build a client; 0, 65536 and abc are refused, with and without a name", () => {
    for (const port of ["1", "65535"]) {
      assert.equal(resolveConfig(pemOptions({ serverAddr: `localhost:${port}` }), {}).verificationName, "localhost");
    }
    for (const port of ["0", "65536", "abc"]) {
      refusal(() => resolveConfig(pemOptions({ serverAddr: `localhost:${port}` }), {}));
      refusal(() => resolveConfig(pemOptions({ serverAddr: `localhost:${port}`, serverName: "localhost" }), {}));
    }
  });
});

describe("the TLS server name", () => {
  test("is the verification name without its trailing dots, as Go's TLS client sends it", () => {
    const dotted = resolveConfig(pemOptions({ serverAddr: "auth.example.com.:443" }), {});
    assert.equal(dotted.verificationName, "auth.example.com.");
    assert.equal(dotted.channelOptions["grpc.ssl_target_name_override"], "auth.example.com");
    const named = resolveConfig(pemOptions({ serverAddr: "127.0.0.1:443", serverName: "localhost." }), {});
    assert.equal(named.channelOptions["grpc.ssl_target_name_override"], "localhost");
    const derived = resolveConfig(pemOptions({ serverAddr: "localhost..:443" }), {});
    assert.equal(derived.verificationName, "localhost..");
    assert.equal(derived.channelOptions["grpc.ssl_target_name_override"], "localhost");
    const plain = resolveConfig(pemOptions(), {});
    assert.equal(plain.channelOptions["grpc.ssl_target_name_override"], "auth.example.com");
  });

  test("SDK-ADR-008: a server name of dots alone is refused", () => {
    assert.match(
      refusal(() => resolveConfig(pemOptions({ serverName: "..." }), {})).message,
      /the server name "\.\.\." is not a DNS name or an IP address/,
    );
  });

  test("SDK-ADR-005: a host of dots alone is the verification name, unchecked", () => {
    for (const serverAddr of [".", "..:443"]) {
      const config = resolveConfig(pemOptions({ serverAddr }), {});
      assert.equal(config.verificationName, serverAddr.replace(/:443$/, ""));
      assert.equal(config.channelOptions["grpc.ssl_target_name_override"], "");
    }
  });

  test("an IP address given as the server name is the name the certificate is verified against", () => {
    const ip = resolveConfig(pemOptions({ serverAddr: "auth.example.com:443", serverName: "10.0.0.5" }), {});
    assert.equal(ip.verificationName, "10.0.0.5");
    assert.equal(ip.channelOptions["grpc.ssl_target_name_override"], "10.0.0.5");
  });
});

describe("the options and the environment", () => {
  test("an option takes precedence over its variable", () => {
    const env: Environment = {
      YDFI_SERVER_ADDR: "closed.example.com:1",
      YDFI_SERVER_NAME: "env.example.com",
      YDFI_TLS_CERT_PATH: "/nonexistent/tenant-a/rp.crt",
      YDFI_TLS_KEY_PATH: "/nonexistent/tenant-a/rp.key",
      YDFI_TLS_CA_PATH: "/nonexistent/tenant-a/ca.pem",
    };
    const config = resolveConfig(pemOptions({ serverName: "option.example.com" }), env);
    assert.equal(config.target, "dns:///auth.example.com:443");
    assert.equal(config.verificationName, "option.example.com");
    assert.equal(config.files, undefined);
  });

  test("the environment alone configures a client, with its files at absolute paths", (t) => {
    const dir = tempDir(t);
    writeFileSync(join(dir, "rp.crt"), rp.cert);
    writeFileSync(join(dir, "rp.key"), rp.key);
    writeFileSync(join(dir, "ca.pem"), ca.cert);
    const config = resolveConfig(
      {},
      {
        YDFI_SERVER_ADDR: "127.0.0.1:50051",
        YDFI_SERVER_NAME: "localhost",
        YDFI_TLS_CERT_PATH: join(dir, "rp.crt"),
        YDFI_TLS_KEY_PATH: join(dir, "rp.key"),
        YDFI_TLS_CA_PATH: join(dir, "ca.pem"),
      },
    );
    assert.equal(config.verificationName, "localhost");
    assert.deepEqual(config.files, { certPath: join(dir, "rp.crt"), keyPath: join(dir, "rp.key") });
    assert.deepEqual(config.identity.chain, [rp.der]);
  });

  test("SDK-017: an empty serverAddr is refused and not filled from the environment", () => {
    const err = refusal(() => resolveConfig(pemOptions({ serverAddr: "" }), { YDFI_SERVER_ADDR: "auth.example.com" }));
    assert.match(err.message, /serverAddr was given an empty address/);
  });

  test("an empty serverName, or an empty variable, is the same as none", () => {
    const config = resolveConfig(pemOptions({ serverName: "" }), { YDFI_SERVER_NAME: "env.example.com" });
    assert.equal(config.verificationName, "env.example.com");
    assert.equal(resolveConfig(pemOptions(), { YDFI_SERVER_NAME: "" }).verificationName, "auth.example.com");
  });

  test("an empty required variable is the same as one not set, and is refused as missing, not read", () => {
    assert.match(
      refusal(() => resolveConfig({ certPem: rp.cert, keyPem: rp.key, caPem: ca.cert }, { YDFI_SERVER_ADDR: "" })).message,
      /^a server address is required/,
    );
    for (const env of [
      { YDFI_TLS_CERT_PATH: "", YDFI_TLS_KEY_PATH: "/nonexistent/tenant-a/rp.key" },
      { YDFI_TLS_CERT_PATH: "/nonexistent/tenant-a/rp.crt", YDFI_TLS_KEY_PATH: "" },
    ]) {
      assert.match(
        refusal(() => resolveConfig({ serverAddr: "auth.example.com", caPem: ca.cert }, env)).message,
        /^a certificate and key are required/,
        JSON.stringify(env),
      );
    }
    assert.match(
      refusal(() => resolveConfig({ serverAddr: "auth.example.com", certPem: rp.cert, keyPem: rp.key }, { YDFI_TLS_CA_PATH: "" }))
        .message,
      /^the deployment's CA bundle is required/,
    );
  });

  test("SDK-005: missing required material is refused, each by its own message", () => {
    assert.match(
      refusal(() => resolveConfig({ serverAddr: "auth.example.com", certPem: rp.cert, caPem: ca.cert }, {})).message,
      /parse the key: the file holds no PEM private key/,
    );
    assert.match(refusal(() => resolveConfig({}, {})).message, /a server address is required/);
    assert.match(
      refusal(() => resolveConfig({ serverAddr: "auth.example.com", caPem: ca.cert }, {})).message,
      /a certificate and key are required/,
    );
    assert.match(
      refusal(() => resolveConfig({ serverAddr: "auth.example.com", certPem: rp.cert, keyPem: rp.key }, {})).message,
      /the deployment's CA bundle is required/,
    );
  });

  test("SDK-006: half a pair is refused: a certificate without its key names the missing key, and one certificate variable alone is unused", (t) => {
    const dir = tempDir(t);
    writeFileSync(join(dir, "rp.crt"), rp.cert);
    writeFileSync(join(dir, "rp.key"), rp.key);
    for (const keyPath of [undefined, ""]) {
      for (const env of [{}, { YDFI_TLS_KEY_PATH: join(dir, "rp.key") }]) {
        assert.equal(
          refusal(() =>
            resolveConfig(pemOptions({ certPem: undefined, keyPem: undefined, certPath: join(dir, "rp.crt"), keyPath }), env),
          ).message,
          "certPath is given without keyPath; the two are given together, and YDFI_TLS_KEY_PATH is not read when certPath is given",
        );
      }
    }
    // The certificate file is read before the key path is looked at.
    assert.equal(
      refusal(() => resolveConfig(pemOptions({ certPem: undefined, keyPem: undefined, certPath: join(dir, "absent.crt") }), {}))
        .message,
      "read absent.crt: no such file or directory",
    );
    assert.match(
      refusal(() => resolveConfig(pemOptions({ keyPem: undefined }), {})).message,
      /parse the key: the file holds no PEM private key/,
    );
    const err = refusal(() =>
      resolveConfig(
        { serverAddr: "auth.example.com", caPem: ca.cert },
        { YDFI_TLS_CERT_PATH: "/nonexistent/tenant-a/rp.crt" },
      ),
    );
    assert.equal(
      err.message,
      "a certificate and key are required: YDFI_TLS_CERT_PATH is set without YDFI_TLS_KEY_PATH, and the two are used together",
    );
    assert.equal(
      refusal(() =>
        resolveConfig({ serverAddr: "auth.example.com", caPem: ca.cert }, { YDFI_TLS_KEY_PATH: "/nonexistent/tenant-a/rp.key" }),
      ).message,
      "a certificate and key are required: YDFI_TLS_KEY_PATH is set without YDFI_TLS_CERT_PATH, and the two are used together",
    );
  });

  test("SDK-CFG-003: a key given without its certificate is ignored", (t) => {
    const dir = tempDir(t);
    writeFileSync(join(dir, "rp.crt"), rp.cert);
    writeFileSync(join(dir, "rp.key"), rp.key);
    const env: Environment = { YDFI_TLS_CERT_PATH: join(dir, "rp.crt"), YDFI_TLS_KEY_PATH: join(dir, "rp.key") };
    // A key alone: the variables give the certificate.
    for (const key of [{ keyPath: "/nonexistent/tenant-a/rp.key" }, { keyPem: other.key }]) {
      const config = resolveConfig({ serverAddr: "auth.example.com", caPem: ca.cert, ...key }, env);
      assert.deepEqual(config.files, { certPath: join(dir, "rp.crt"), keyPath: join(dir, "rp.key") });
      assert.deepEqual(config.identity.chain, [rp.der]);
    }
    // Files with a key PEM, and PEM with a key path: the certificate given is used, never "both".
    const files = resolveConfig(
      pemOptions({ certPem: undefined, keyPem: other.key, certPath: join(dir, "rp.crt"), keyPath: join(dir, "rp.key") }),
      {},
    );
    assert.deepEqual(files.identity.chain, [rp.der]);
    const pem = resolveConfig(pemOptions({ keyPath: "/nonexistent/tenant-a/rp.key" }), env);
    assert.deepEqual(pem.identity.chain, [rp.der]);
    assert.equal(pem.files, undefined);
    // An empty certificate path is absent, so certificate PEM is not "both".
    assert.deepEqual(resolveConfig(pemOptions({ certPath: "" }), {}).identity.chain, [rp.der]);
  });

  test("SDK-CFG-003: certificate PEM given empty is given, and refused without reading the variables", () => {
    const err = refusal(() =>
      resolveConfig(pemOptions({ certPem: "", keyPem: undefined }), {
        YDFI_TLS_CERT_PATH: "/nonexistent/tenant-a/rp.crt",
        YDFI_TLS_KEY_PATH: "/nonexistent/tenant-a/rp.key",
      }),
    );
    assert.equal(err.message, "parse the certificate: no certificate found");
  });

  test("SDK-007: the same material twice is refused before any file is read", () => {
    assert.match(
      refusal(() => resolveConfig(pemOptions({ certPath: "/nonexistent/rp.crt", keyPath: "/nonexistent/rp.key" }), {}))
        .message,
      /given both as files and as PEM/,
    );
    assert.match(
      refusal(() => resolveConfig(pemOptions({ caPath: "/nonexistent/ca.pem" }), {})).message,
      /given both as a file and as PEM/,
    );
  });

  test("a file the environment names is not read when PEM is given", () => {
    const config = resolveConfig(pemOptions(), {
      YDFI_TLS_CERT_PATH: "/nonexistent/tenant-a/rp.crt",
      YDFI_TLS_KEY_PATH: "/nonexistent/tenant-a/rp.key",
      YDFI_TLS_CA_PATH: "/nonexistent/tenant-a/ca.pem",
    });
    assert.deepEqual(config.identity.chain, [rp.der]);
  });

  test("PEM given as bytes is copied and the caller's bytes are left as they were", () => {
    const certBytes = Buffer.from(rp.cert);
    const keyBytes = new Uint8Array(Buffer.from(rp.key));
    const config = resolveConfig(pemOptions({ certPem: certBytes, keyPem: keyBytes }), {});
    certBytes.fill(0);
    keyBytes.fill(0);
    assert.deepEqual(config.identity.chain, [rp.der]);
    const again = Buffer.from(other.cert);
    resolveConfig(pemOptions({ certPem: again, keyPem: other.key }), {});
    assert.equal(again.toString(), other.cert);
  });

  test("null options and null settings are not given", () => {
    assert.match(refusal(() => resolveConfig(null, {})).message, /a server address is required/);
    assert.match(refusal(() => resolveConfig(undefined, {})).message, /a server address is required/);
    const config = resolveConfig(
      pemOptions({ serverName: null, certPath: null, keyPath: null, caPath: null, userAgent: null, keepalive: null }),
      { YDFI_SERVER_NAME: "env.example.com" },
    );
    assert.equal(config.verificationName, "env.example.com");
    assert.equal(config.channelOptions["grpc.primary_user_agent"], `ydentifi-typescript/${VERSION}`);
    assert.equal(config.channelOptions["grpc.keepalive_time_ms"], undefined);
    assert.equal(config.timeout, DEFAULT_TIMEOUT);
    const fromEnv = resolveConfig(pemOptions({ serverAddr: null }), { YDFI_SERVER_ADDR: "env.example.com:8443" });
    assert.equal(fromEnv.target, "dns:///env.example.com:8443");
    const keepalive = resolveConfig(pemOptions({ keepalive: { interval: 30_000, timeout: null } }), {}).channelOptions;
    assert.equal(keepalive["grpc.keepalive_timeout_ms"], 20_000);
  });

  test("options that are not an object are refused", () => {
    for (const options of ["auth.example.com", 443, true]) {
      assert.match(refusal(() => resolveConfig(options as never, {})).message, /the options are not an object/);
    }
  });

  test("an option of the wrong type is refused", () => {
    assert.match(
      refusal(() => resolveConfig(pemOptions({ serverAddr: 443 as unknown as string }), {})).message,
      /serverAddr is not a string/,
    );
    assert.match(
      refusal(() => resolveConfig(pemOptions({ certPem: 1 as unknown as string }), {})).message,
      /certPem is not a string or a Uint8Array/,
    );
  });
});

describe("the files of the TLS material", () => {
  test("SDK-008: a file that does not exist is named by its base name only", () => {
    const err = refusal(() =>
      resolveConfig(
        pemOptions({
          certPem: undefined,
          keyPem: undefined,
          certPath: "/nonexistent/tenant-a/rp-cert.pem",
          keyPath: "/nonexistent/tenant-a/rp-key.pem",
        }),
        {},
      ),
    );
    assert.equal(err.message, "read rp-cert.pem: no such file or directory");
  });

  test("a CA bundle given as a file option is read", (t) => {
    const path = join(tempDir(t), "ca.pem");
    writeFileSync(path, ca.cert);
    assert.deepEqual(resolveConfig(pemOptions({ caPem: undefined, caPath: path }), {}).ca, resolveConfig(pemOptions(), {}).ca);
  });

  test("SDK-008: a directory is refused as not a regular file", (t) => {
    const dir = tempDir(t);
    assert.throws(() => readFileText(dir), { message: `read ${baseName(dir)}: not a regular file` });
  });

  test("SDK-008: a FIFO is refused at once, without being opened", async (t) => {
    const dir = tempDir(t);
    const fifo = join(dir, "rp.crt");
    assert.equal(spawnSync("mkfifo", [fifo]).status, 0, "mkfifo is needed for this case");
    // Opening a FIFO for reading waits for a writer: a refusal that comes at
    // once shows that it was never opened.
    assert.throws(() => readFileText(fifo), { message: "read rp.crt: not a regular file" });
    await assert.rejects(readFileTextAsync(fifo), { message: "read rp.crt: not a regular file" });
  });

  test("SDK-008: a file without read permission is refused with the system's reason", (t) => {
    const dir = tempDir(t);
    const file = join(dir, "rp.key");
    writeFileSync(file, rp.key);
    chmodSync(file, 0o000);
    assert.throws(
      () => readFileSync(file),
      "this case cannot be checked as a user that reads every file, such as root",
    );
    assert.throws(() => readFileText(file), { message: "read rp.key: permission denied" });
  });

  test("a base name never holds a directory", () => {
    const cases: [string, string][] = [
      ["/etc/ydentifi/rp.crt", "rp.crt"],
      ["rp.crt", "rp.crt"],
      ["/etc/ydentifi/..", ".."],
      ["/etc/ydentifi/", "ydentifi"],
      ["/", "/"],
      ["", "."],
    ];
    for (const [path, want] of cases) {
      assert.equal(baseName(path), want, JSON.stringify(path));
    }
  });
});

describe("the other settings", () => {
  test("the user agent is the SDK's unless one is given, and a header-breaking one is refused", () => {
    assert.equal(resolveConfig(pemOptions(), {}).channelOptions["grpc.primary_user_agent"], `ydentifi-typescript/${VERSION}`);
    assert.equal(
      resolveConfig(pemOptions({ userAgent: "" }), {}).channelOptions["grpc.primary_user_agent"],
      `ydentifi-typescript/${VERSION}`,
    );
    assert.equal(
      resolveConfig(pemOptions({ userAgent: "acme-portal/2.1" }), {}).channelOptions["grpc.primary_user_agent"],
      "acme-portal/2.1",
    );
    refusal(() => resolveConfig(pemOptions({ userAgent: "acme\nportal" }), {}));
  });

  test("SDK-CON-005: keepalive is off unless set, and an interval below 10 seconds, a negative one included, is raised", () => {
    const off = resolveConfig(pemOptions(), {}).channelOptions;
    assert.equal(off["grpc.keepalive_time_ms"], undefined);
    for (const interval of [1000, 0, -1, -1e12]) {
      const raised = resolveConfig(pemOptions({ keepalive: { interval } }), {}).channelOptions;
      assert.equal(raised["grpc.keepalive_time_ms"], 10_000, String(interval));
      assert.equal(raised["grpc.keepalive_timeout_ms"], 20_000);
      assert.equal(raised["grpc.keepalive_permit_without_calls"], 0);
    }
    const set = resolveConfig(pemOptions({ keepalive: { interval: 30_000, timeout: 5_000 } }), {}).channelOptions;
    assert.equal(set["grpc.keepalive_time_ms"], 30_000);
    assert.equal(set["grpc.keepalive_timeout_ms"], 5_000);
    assert.equal(
      resolveConfig(pemOptions({ keepalive: { interval: 30_000, timeout: 0 } }), {}).channelOptions["grpc.keepalive_timeout_ms"],
      20_000,
    );
    refusal(() => resolveConfig(pemOptions({ keepalive: { interval: Number.NaN } }), {}));
    refusal(() => resolveConfig(pemOptions({ keepalive: { interval: 30_000, timeout: -1 } }), {}));
    refusal(() => resolveConfig(pemOptions({ keepalive: 30_000 as never }), {}));
  });

  test("SDK-CON-005: an interval or a timeout past the longest Node.js timer is lowered to it, not refused", () => {
    const longest = 2_147_483_647;
    const day = 24 * 60 * 60 * 1000;
    const long = resolveConfig(pemOptions({ keepalive: { interval: day + 1, timeout: day + 1 } }), {}).channelOptions;
    assert.equal(long["grpc.keepalive_time_ms"], day + 1);
    assert.equal(long["grpc.keepalive_timeout_ms"], day + 1);
    const longer = resolveConfig(pemOptions({ keepalive: { interval: 1e15, timeout: 1e15 } }), {}).channelOptions;
    assert.equal(longer["grpc.keepalive_time_ms"], longest);
    assert.equal(longer["grpc.keepalive_timeout_ms"], longest);
  });

  test("SDK-CFG-015: a logger is kept, absent selects process warnings, and one without warn is refused", () => {
    const logger = { warn: (_message: string) => {} };
    assert.equal(resolveConfig(pemOptions({ logger }), {}).logger, logger);
    assert.equal(resolveConfig(pemOptions({ logger: console }), {}).logger, console);
    assert.equal(resolveConfig(pemOptions(), {}).logger, undefined);
    assert.equal(resolveConfig(pemOptions({ logger: null }), {}).logger, undefined);
    for (const bad of [{}, { warn: "x" }, "console", 1]) {
      assert.match(
        refusal(() => resolveConfig(pemOptions({ logger: bad as never }), {})).message,
        /logger is not an object with a warn method/,
      );
    }
  });

  test("the timeout is 30 seconds unless set, null for none, and refused below zero", () => {
    assert.equal(DEFAULT_TIMEOUT, 30_000);
    assert.equal(resolveConfig(pemOptions(), {}).timeout, 30_000);
    assert.equal(resolveConfig(pemOptions({ timeout: null }), {}).timeout, null);
    assert.equal(resolveConfig(pemOptions({ timeout: 1500 }), {}).timeout, 1500);
    refusal(() => resolveConfig(pemOptions({ timeout: -1 }), {}));
    refusal(() => resolveConfig(pemOptions({ timeout: Number.POSITIVE_INFINITY }), {}));
  });

  test("a service config from name resolution is disabled", () => {
    assert.equal(resolveConfig(pemOptions(), {}).channelOptions["grpc.service_config_disable_resolution"], 1);
  });
});
