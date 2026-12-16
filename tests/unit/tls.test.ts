import assert from "node:assert/strict";
import { X509Certificate, generateKeyPairSync } from "node:crypto";
import { describe, test } from "node:test";
import type { ConnectionOptions, PeerCertificate } from "node:tls";

import { credentials } from "@grpc/grpc-js";

import {
  KEY_EXCHANGE_GROUPS,
  channelCredentials,
  checkDates,
  checkServerIdentity,
  contextOptions,
  ipAddressBytes,
  isServerId,
  matchesDnsName,
  parseAltNames,
  parseCaBundle,
  parseIdentity,
  sameChain,
  secureContext,
} from "../../src/tls.js";
import { type Issued, SM2_CERTIFICATE, makeCa, makeCertificate, makeKey, toPem, withUnknownKeyType } from "../support/certs.js";

const ca = makeCa();
const rp = makeCertificate({ commonName: "rp" }, ca);

/** A peer certificate as Node.js gives it to the identity check, with the fields the check reads. */
function peer(subjectaltname: string | undefined, commonName = "localhost"): PeerCertificate {
  return { subject: { CN: commonName }, subjectaltname } as unknown as PeerCertificate;
}

/** A DER element: its tag, its length and its contents. */
function der(tag: number, ...contents: Buffer[]): Buffer {
  const body = Buffer.concat(contents);
  let length: Buffer;
  if (body.length < 0x80) {
    length = Buffer.from([body.length]);
  } else if (body.length < 0x100) {
    length = Buffer.from([0x81, body.length]);
  } else {
    length = Buffer.from([0x82, body.length >> 8, body.length & 0xff]);
  }
  return Buffer.concat([Buffer.from([tag]), length, body]);
}

/**
 * A certificate, as PEM, whose public key is the one given, in SPKI DER.
 * Its signature is not one: a pair is parsed without a check of its chain or
 * of its signatures.
 */
function certificateWithKey(spki: Buffer): string {
  const ecdsaSha256 = der(0x30, der(0x06, Buffer.from([0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02])));
  const name = der(0x30, der(0x31, der(0x30, der(0x06, Buffer.from([0x55, 0x04, 0x03])), der(0x0c, Buffer.from("leaf")))));
  const validity = der(0x30, der(0x17, Buffer.from("250101000000Z")), der(0x17, Buffer.from("350101000000Z")));
  const version = der(0xa0, der(0x02, Buffer.from([2])));
  const tbs = der(0x30, version, der(0x02, Buffer.from([1])), ecdsaSha256, name, validity, name, spki);
  return toPem("CERTIFICATE", der(0x30, tbs, ecdsaSha256, der(0x03, Buffer.from([0, 1, 2, 3]))));
}

describe("the server's identity", () => {
  test("SDK-022: a server ID is spiffe://<trust domain>/server/<name> and nothing else", () => {
    const accepted = [
      "spiffe://ydentifi.local/server/main",
      "spiffe://ydentifi.local/server/Main-2.b_c",
      "SPIFFE://ydentifi.local/server/main",
      "spiffe://ydentifi.local/server/main#",
    ];
    const refused = [
      "spiffe://ydentifi.local/rp/local-rp",
      "spiffe://ydentifi.local/server/",
      "spiffe://ydentifi.local/server/a/b",
      "spiffe://Ydentifi.local/server/main",
      "spiffe://ydentifi.local:443/server/main",
      "spiffe://user@ydentifi.local/server/main",
      "spiffe://ydentifi.local/server/main?x=1",
      "spiffe://ydentifi.local/server/main#frag",
      "spiffe://ydentifi.local/server/ma%69n",
      "spiffe://ydentifi.local/server/.",
      "spiffe://ydentifi.local/server/..",
      "https://ydentifi.local/server/main",
      "spiffe:///server/main",
      "",
    ];
    for (const uri of accepted) {
      assert.ok(isServerId(uri), uri);
    }
    for (const uri of refused) {
      assert.ok(!isServerId(uri), uri);
    }
  });

  test("the server's certificate must name the host and exactly one server ID", () => {
    const id = "URI:spiffe://ydentifi.local/server/main";
    assert.equal(checkServerIdentity("localhost", peer(`DNS:localhost, IP Address:127.0.0.1, ${id}`)), undefined);
    assert.equal(checkServerIdentity("127.0.0.1", peer(`DNS:localhost, IP Address:127.0.0.1, ${id}`)), undefined);
    const refused = [
      ["localhost", "DNS:localhost"],
      ["localhost", `DNS:localhost, ${id}, URI:spiffe://ydentifi.local/server/other`],
      ["localhost", "DNS:localhost, URI:spiffe://ydentifi.local/rp/local-rp"],
      ["other.example", `DNS:localhost, ${id}`],
      ["localhost", id],
      ["localhost", undefined],
    ] as const;
    for (const [host, names] of refused) {
      assert.ok(checkServerIdentity(host, peer(names)) instanceof Error, `${host} ${String(names)}`);
    }
  });

  test("a name that Node.js writes as a JSON string is read as one name", () => {
    assert.deepEqual(parseAltNames("DNS:localhost, IP Address:127.0.0.1, URI:spiffe://ydentifi.local/server/main"), [
      { type: "DNS", value: "localhost" },
      { type: "IP Address", value: "127.0.0.1" },
      { type: "URI", value: "spiffe://ydentifi.local/server/main" },
    ]);
    // A DNS name that holds a comma cannot add a URI name.
    const crafted = 'DNS:"a, URI:spiffe://ydentifi.local/server/main, DNS:b"';
    assert.deepEqual(parseAltNames(crafted), [
      { type: "DNS", value: "a, URI:spiffe://ydentifi.local/server/main, DNS:b" },
    ]);
    assert.ok(checkServerIdentity("localhost", peer(`DNS:localhost, ${crafted}`)) instanceof Error);
    assert.deepEqual(parseAltNames(""), []);
    assert.equal(parseAltNames('DNS:"unterminated'), undefined);
    assert.equal(parseAltNames("no colon"), undefined);
    assert.equal(parseAltNames('DNS:"a"x'), undefined);
    assert.equal(
      checkServerIdentity("localhost", peer('DNS:"unterminated'))?.message,
      "the server's certificate has subject alternative names this client cannot read",
    );
  });
});

describe("the TLS material", () => {
  test("a certificate, its chain and its key are read, with the leaf's dates", () => {
    const identity = parseIdentity(rp.cert + ca.cert, rp.key);
    assert.deepEqual(identity.chain, [rp.der, ca.der]);
    assert.ok(identity.notBefore < new Date() && new Date() < identity.notAfter);
    assert.match(identity.keyPem, /^-{5}BEGIN PRIVATE KEY-{5}\n/);
  });

  test("an EC key in its SEC 1 form is read", () => {
    const sec1 = rp.privateKey.export({ type: "sec1", format: "pem" }).toString();
    assert.deepEqual(parseIdentity(rp.cert, sec1).chain, [rp.der]);
  });

  test("SDK-009: material that does not parse is refused, each with a fixed text", () => {
    const corrupt = "-----BEGIN CERTIFICATE-----\nbm90IGEgY2VydGlmaWNhdGU=\n-----END CERTIFICATE-----\n";
    const cases: [string, string, string][] = [
      ["not a pem", rp.key, "parse the certificate: no certificate found"],
      [rp.cert, "not a pem", "parse the key: the file holds no PEM private key"],
      [rp.cert, makeKey(), "the key is not the certificate's"],
      [rp.cert + corrupt, rp.key, "parse certificate 2 of the chain: not an X.509 certificate"],
      [withUnknownKeyType(rp), rp.key, "parse certificate 1 of the chain: a public key of a type this SDK cannot use"],
      [toPem("CERTIFICATE", Buffer.concat([rp.der, Buffer.from([0, 0])])), rp.key, "parse certificate 1 of the chain: bytes follow the certificate"],
      [rp.cert, toPem("PRIVATE KEY", Buffer.from("not a key")), "parse the key: a key of a type this SDK cannot use"],
      [rp.cert, rp.key.replace(/PRIVATE KEY/g, "ENCRYPTED PRIVATE KEY"), "parse the key: a key of a type this SDK cannot use"],
    ];
    for (const [cert, key, message] of cases) {
      assert.throws(() => parseIdentity(cert, key), { message });
    }
  });

  test("SDK-CFG-009: a leaf whose key is RSA, ECDSA or Ed25519 is read, and one of any other type refused", () => {
    for (const pair of [generateKeyPairSync("ed25519"), generateKeyPairSync("rsa", { modulusLength: 1024 })]) {
      const cert = certificateWithKey(pair.publicKey.export({ type: "spki", format: "der" }));
      assert.equal(parseIdentity(cert, pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString()).chain.length, 1);
    }
    const refused = [
      generateKeyPairSync("ed448"),
      generateKeyPairSync("x25519"),
      generateKeyPairSync("rsa-pss", { modulusLength: 1024 }),
    ];
    for (const pair of refused) {
      const cert = certificateWithKey(pair.publicKey.export({ type: "spki", format: "der" }));
      assert.throws(() => parseIdentity(cert, pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString()), {
        message: "parse certificate 1 of the chain: a public key of a type this SDK cannot use",
      });
    }
  });

  test("SDK-CFG-009: a leaf whose key is of a type Node.js does not name, an SM2 key, is refused", () => {
    assert.equal(new X509Certificate(SM2_CERTIFICATE).publicKey.asymmetricKeyType, undefined);
    assert.throws(() => parseIdentity(SM2_CERTIFICATE, rp.key), {
      message: "parse certificate 1 of the chain: a public key of a type this SDK cannot use",
    });
  });

  test("SDK-CFG-009: a key block is PRIVATE KEY or a type that ends with a space and PRIVATE KEY", () => {
    assert.throws(() => parseIdentity(rp.cert, rp.key.replace(/PRIVATE KEY/g, "XPRIVATE KEY")), {
      message: "parse the key: the file holds no PEM private key",
    });
    assert.throws(() => parseIdentity(rp.cert, rp.key.replace(/PRIVATE KEY/g, "DSA PRIVATE KEY")), {
      message: "parse the key: a key of a type this SDK cannot use",
    });
    // A block before the first key block is skipped.
    assert.deepEqual(parseIdentity(rp.cert, rp.key.replace(/PRIVATE KEY/g, "XPRIVATE KEY") + rp.key).chain, [rp.der]);
  });

  test("a key that is not PEM is refused without its contents", () => {
    const body = rp.key.split("\n").filter((line) => !line.startsWith("-----")).join("");
    const forms = [rp.key.replaceAll("\n", "\\n"), rp.key.replaceAll("\n", " "), rp.key.replaceAll("\n", ""), body];
    const chunk = body.slice(10, 40);
    for (const [i, form] of forms.entries()) {
      for (const run of [() => parseIdentity(rp.cert, form), () => parseIdentity(form, form), () => parseCaBundle(form)]) {
        assert.throws(run, (err: Error) => {
          assert.ok(!err.message.includes(chunk), `form ${i} leaks the key: ${err.message}`);
          return true;
        });
      }
    }
  });

  test("SDK-009: a CA bundle that does not parse, or is empty, is refused", () => {
    assert.equal(parseCaBundle(rp.key + ca.cert).length, 1);
    assert.throws(() => parseCaBundle(rp.key), { message: "the CA bundle holds no certificate" });
    assert.throws(() => parseCaBundle(""), { message: "the CA bundle holds no certificate" });
    assert.throws(
      () => parseCaBundle(`-----BEGIN CERTIFICATE-----\nbm90IGEgY2VydGlmaWNhdGU=\n-----END CERTIFICATE-----\n${ca.cert}`),
      { message: "parse the CA bundle: not an X.509 certificate" },
    );
  });

  test("a certificate outside its validity period is refused by the file's name", () => {
    const later = makeCertificate({ notBefore: new Date(Date.now() + 3_600_000) }, ca);
    const past = makeCertificate({ notBefore: new Date(Date.now() - 7_200_000), notAfter: new Date(Date.now() - 3_600_000) }, ca);
    assert.throws(() => checkDates(parseIdentity(later.cert, later.key), "rp.crt"), /^Error: rp\.crt is not valid until /);
    assert.throws(() => checkDates(parseIdentity(past.cert, past.key), "rp.crt"), /^Error: rp\.crt expired at /);
    checkDates(parseIdentity(rp.cert, rp.key), "rp.crt");
  });

  test("the same certificates in another encoding are the same chain", () => {
    const rewrapped = rp.cert.replaceAll("\n", "\r\n");
    assert.ok(sameChain(parseIdentity(rewrapped, rp.key).chain, [rp.der]));
    assert.ok(!sameChain([rp.der], [ca.der]));
    assert.ok(!sameChain([rp.der], [rp.der, ca.der]));
  });

  test("SDK-TLS-002: the TLS context offers the hybrid post-quantum key exchange first and X25519 next, each with a key share, over TLS 1.3", () => {
    assert.deepEqual(KEY_EXCHANGE_GROUPS.split(":"), ["*X25519MLKEM768", "*X25519", "P-256", "P-384"]);
    const options = contextOptions(parseIdentity(rp.cert, rp.key), parseCaBundle(ca.cert));
    assert.equal(options.minVersion, "TLSv1.3");
    assert.equal(options.ecdhCurve, KEY_EXCHANGE_GROUPS);
    assert.deepEqual(options.ca, parseCaBundle(ca.cert));
    secureContext(parseIdentity(rp.cert, rp.key), parseCaBundle(ca.cert));
  });

  test("a key that the TLS library refuses, an RSA key of 512 bits, is refused with a fixed text", () => {
    const pair = generateKeyPairSync("rsa", { modulusLength: 512 });
    const cert = certificateWithKey(pair.publicKey.export({ type: "spki", format: "der" }));
    const identity = parseIdentity(cert, pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString());
    assert.throws(() => secureContext(identity, parseCaBundle(ca.cert)), {
      message: "the TLS library refused the certificate, its key or the CA bundle",
    });
  });

  test("SDK-TLS-004: a channel checks the server's certificate against the verification name, not the TLS server name", () => {
    const context = secureContext(parseIdentity(rp.cert, rp.key), parseCaBundle(ca.cert));
    const SERVER_ID = "URI:spiffe://ydentifi.local/server/main";
    // grpc-js builds a connection's TLS options without a socket; the check
    // it installs is called with the TLS server name, which the client sets
    // to the verification name without its trailing dots.
    const check = (verificationName: string) => {
      const connector = channelCredentials(context, verificationName)._createSecureConnector(
        { scheme: "dns", path: "auth.example.com:443" },
        { "grpc.ssl_target_name_override": "auth.example.com" },
      );
      const options = (connector as unknown as { connectionOptions: ConnectionOptions }).connectionOptions;
      assert.equal(options.servername, "auth.example.com");
      return options.checkServerIdentity?.("auth.example.com", peer(`DNS:auth.example.com, ${SERVER_ID}`));
    };
    assert.equal(check("auth.example.com"), undefined);
    assert.equal(check("auth.example.com."), undefined);
    assert.ok(check("auth.example.com..") instanceof Error);
    assert.ok(check("other.example.com") instanceof Error);
    assert.ok(!channelCredentials(context, "auth.example.com")._equals(credentials.createFromSecureContext(context)));
  });
});

describe("the verification name against the server's certificate", () => {
  const SERVER_ID = "URI:spiffe://ydentifi.local/server/main";

  function names(name: string, altNames: string): boolean {
    return checkServerIdentity(name, peer(`${altNames}, ${SERVER_ID}`)) === undefined;
  }

  test("SDK-TLS-004: a DNS name compares without regard to ASCII case, ignoring one trailing dot of the name", () => {
    assert.ok(names("Auth.Example.COM", "DNS:auth.example.com"));
    assert.ok(names("auth.example.com", "DNS:AUTH.example.com"));
    assert.ok(names("auth.example.com.", "DNS:auth.example.com"));
    assert.ok(!names("auth.example.com..", "DNS:auth.example.com"));
    assert.ok(!names("auth.example.com", "DNS:auth.example.com."));
    assert.ok(!names("auth.example.co", "DNS:auth.example.com"));
  });

  test("SDK-TLS-004: a leftmost label * matches any one label, and a * anywhere else is a character", () => {
    assert.ok(names("a.example.com", "DNS:*.example.com"));
    assert.ok(names("a.com", "DNS:*.com"));
    assert.ok(!names("example.com", "DNS:*.example.com"));
    assert.ok(!names("a.b.example.com", "DNS:*.example.com"));
    assert.ok(!names("foo.example.com", "DNS:f*.example.com"));
    assert.ok(!names("a.b.com", "DNS:a.*.com"));
    assert.ok(names("f*.example.com", "DNS:f*.example.com"));
  });

  test("SDK-TLS-004: a *.tld name of a certificate as Node.js reads it matches one label", () => {
    const cert = new X509Certificate(makeCertificate({ dnsNames: ["*.com"], uris: [SERVER_ID.slice(4)] }, ca).der).toLegacyObject();
    assert.equal(checkServerIdentity("auth.com", cert), undefined);
  });

  test("SDK-TLS-004: an IP address compares as an address with the IP addresses only", () => {
    // Node.js writes an IPv6 address of a certificate as eight groups in upper case.
    assert.ok(names("::1", "IP Address:0:0:0:0:0:0:0:1"));
    assert.ok(names("[::1]", "IP Address:0:0:0:0:0:0:0:1"));
    assert.ok(names("2001:db8::1", "IP Address:2001:DB8:0:0:0:0:0:1"));
    assert.ok(names("[2001:DB8::1]", "IP Address:2001:DB8:0:0:0:0:0:1"));
    assert.ok(names("127.0.0.1", "IP Address:127.0.0.1"));
    assert.ok(names("::ffff:127.0.0.1", "IP Address:127.0.0.1"));
    assert.ok(!names("::1", "IP Address:0:0:0:0:0:0:0:2"));
    assert.ok(!names("127.0.0.1", "DNS:127.0.0.1"));
    assert.ok(!names("[::1]", "DNS:[::1]"));
    assert.ok(!names("localhost", "IP Address:127.0.0.1"));
    assert.ok(!names("127.0.0.1", "IP Address:<invalid length=5>"));
    // Only an IPv6 address is an address in brackets.
    assert.ok(!names("[127.0.0.1]", "IP Address:127.0.0.1"));
  });

  test("a leftmost label * does not match an empty label", () => {
    assert.equal(matchesDnsName(".x.com", "*.x.com"), false);
    assert.equal(matchesDnsName(".x.com.", "*.x.com"), false);
    assert.ok(!names(".x.com", "DNS:*.x.com"));
    assert.ok(names("a.x.com", "DNS:*.x.com"));
  });

  test("a DNS name compares with the DNS names only, never a URI or an email address", () => {
    assert.ok(!names("auth.example.com", "email:auth.example.com"));
    assert.ok(!names("auth.example.com", "DNS:other.example.com, email:auth.example.com"));
    assert.equal(
      checkServerIdentity("auth.example.com", peer(`URI:auth.example.com, ${SERVER_ID}`))?.message,
      'the server\'s certificate does not name "auth.example.com"',
    );
    assert.ok(names("auth.example.com", "email:auth.example.com, DNS:auth.example.com"));
  });

  test("an empty name, or an empty DNS name of the certificate, matches nothing", () => {
    assert.equal(matchesDnsName("localhost", ""), false);
    assert.equal(matchesDnsName(".", "localhost"), false);
    assert.equal(matchesDnsName("", ""), false);
  });

  test("the bytes of an IP address", () => {
    assert.deepEqual(ipAddressBytes("::"), Buffer.alloc(16));
    assert.deepEqual(ipAddressBytes("1::"), Buffer.from([0, 1, ...new Array<number>(14).fill(0)]));
    assert.deepEqual(ipAddressBytes("::ffff:1.2.3.4"), ipAddressBytes("1.2.3.4"));
    assert.deepEqual(ipAddressBytes("::102:304"), ipAddressBytes("::1.2.3.4"));
    assert.deepEqual(ipAddressBytes("1:2:3:4:5:6:7:8"), Buffer.from([0, 1, 0, 2, 0, 3, 0, 4, 0, 5, 0, 6, 0, 7, 0, 8]));
    assert.equal(ipAddressBytes("fe80::1%eth0"), undefined);
    assert.equal(ipAddressBytes("localhost"), undefined);
    assert.ok(matchesDnsName("A.B", "a.b"));
  });
});

// The checks of the server's certificate, made on certificates as Node.js
// reads them from the wire (the legacy object that a TLS socket gives), with
// no socket.
describe("the server's certificate", () => {
  const SERVER_ID = "spiffe://ydentifi.local/server/main";

  function asPeer(issued: Issued): PeerCertificate {
    return new X509Certificate(issued.der).toLegacyObject();
  }

  function server(fields: Parameters<typeof makeCertificate>[0]): PeerCertificate {
    return asPeer(makeCertificate(fields, ca));
  }

  test("is accepted when it names the host and exactly one server ID", () => {
    const cert = server({ commonName: "server", dnsNames: ["localhost"], ipAddresses: ["127.0.0.1"], uris: [SERVER_ID] });
    assert.equal(checkServerIdentity("localhost", cert), undefined);
    assert.equal(checkServerIdentity("LOCALHOST", cert), undefined);
    assert.equal(checkServerIdentity("127.0.0.1", cert), undefined);
  });

  test("is refused when it does not name the host", () => {
    const cert = server({ dnsNames: ["localhost"], uris: [SERVER_ID] });
    assert.ok(checkServerIdentity("other.example", cert) instanceof Error);
    assert.ok(checkServerIdentity("127.0.0.1", cert) instanceof Error, "an IP address is matched against IP addresses only");
  });

  test("is refused when it names no server ID, two, or another kind of ID", () => {
    for (const uris of [[], [SERVER_ID, "spiffe://ydentifi.local/server/other"], ["spiffe://ydentifi.local/rp/local-rp"]]) {
      const err = checkServerIdentity("localhost", server({ dnsNames: ["localhost"], uris }));
      assert.ok(err instanceof Error, JSON.stringify(uris));
      assert.match(err.message, /does not name a Ydentifi server/);
    }
  });

  test("is refused when only its common name names the host", () => {
    const withId = server({ commonName: "localhost", uris: [SERVER_ID] });
    assert.ok(checkServerIdentity("localhost", withId) instanceof Error);
    const bare = server({ commonName: "localhost" });
    assert.ok(checkServerIdentity("localhost", bare) instanceof Error);
  });

  test("a DNS name that holds a comma cannot add a server ID", () => {
    const crafted = server({ dnsNames: ["localhost", `a, URI:${SERVER_ID}, DNS:b`] });
    assert.match(crafted.subjectaltname ?? "", /^DNS:localhost, DNS:"a/, "Node.js writes the name as a JSON string");
    assert.deepEqual(parseAltNames(crafted.subjectaltname ?? ""), [
      { type: "DNS", value: "localhost" },
      { type: "DNS", value: `a, URI:${SERVER_ID}, DNS:b` },
    ]);
    assert.ok(checkServerIdentity("localhost", crafted) instanceof Error);
  });
});

describe("PEM", () => {
  test("a BEGIN line without its END line is refused as not PEM", () => {
    const unterminated = "-----BEGIN CERTIFICATE-----\nbm90IGEgY2VydGlmaWNhdGU=\n";
    assert.throws(() => parseIdentity(rp.cert + unterminated, rp.key), {
      message: "parse the certificate: the file is not PEM",
    });
    assert.throws(() => parseIdentity(rp.cert, rp.key.replace(/-----END PRIVATE KEY-----\n$/, "")), {
      message: "parse the key: the file is not PEM",
    });
    assert.throws(() => parseCaBundle(ca.cert + unterminated), { message: "parse the CA bundle: the file is not PEM" });
    assert.throws(() => parseCaBundle(unterminated + ca.cert), { message: "parse the CA bundle: the file is not PEM" });
  });

  test("a block whose body is not base64 is refused as not PEM", () => {
    const notBase64 = "-----BEGIN CERTIFICATE-----\n@@@@\n-----END CERTIFICATE-----\n";
    assert.throws(() => parseIdentity(notBase64, rp.key), { message: "parse the certificate: the file is not PEM" });
    assert.throws(() => parseCaBundle(notBase64), { message: "parse the CA bundle: the file is not PEM" });
  });
});
