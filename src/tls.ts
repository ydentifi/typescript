// The TLS material of a client, and the verification of the server.
//
// The handshake is TLS 1.3 only and offers the hybrid post-quantum key
// exchange X25519MLKEM768 first. The server is verified against the
// deployment's CA bundle only, never the system's trust store, and must name
// itself a Ydentifi server by its SPIFFE ID.

import { X509Certificate, createPrivateKey, type KeyObject } from "node:crypto";
import { isIP } from "node:net";
import tls, { type PeerCertificate, type SecureContext } from "node:tls";

import { type ChannelCredentials, credentials } from "@grpc/grpc-js";

/**
 * The key exchange groups the handshake offers, in order of preference. The
 * first ClientHello carries a key share for each group marked `*`.
 */
export const KEY_EXCHANGE_GROUPS = "*X25519MLKEM768:*X25519:P-256:P-384";

/** A client certificate chain with its key, and the dates of its leaf. */
export interface Identity {
  /** The chain, as PEM. */
  readonly certPem: string;
  /** The key, as PKCS #8 PEM. */
  readonly keyPem: string;
  /** The DER encoding of each certificate of the chain. */
  readonly chain: readonly Buffer[];
  readonly notBefore: Date;
  readonly notAfter: Date;
}

/** A PEM block: its label and the bytes it encodes. */
interface PemBlock {
  label: string;
  der: Buffer;
}

/**
 * A PEM block: the BEGIN line, a line break, the body, and the END line of
 * the same label. The body is checked to be base64 once it is found.
 */
const PEM_BLOCK = /-----BEGIN ([A-Z0-9 ]+)-----\r?\n([^-]*)-----END \1-----/g;

/** Base64 without whitespace, padded. */
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/**
 * Returns the PEM blocks of a text, in order; text between the blocks is
 * skipped. A BEGIN line without its END line, and a body that is not base64,
 * are refused with a fixed text, since a parser's own error can carry the
 * bytes it stopped at, which in a key file are the key.
 */
function pemBlocks(text: string, what: string): PemBlock[] {
  const blocks: PemBlock[] = [];
  for (const m of text.matchAll(PEM_BLOCK)) {
    const body = (m[2] ?? "").replace(/\s/g, "");
    if (!BASE64.test(body)) {
      throw new Error(`parse ${what}: the file is not PEM`);
    }
    blocks.push({ label: m[1] ?? "", der: Buffer.from(body, "base64") });
  }
  if (text.split("-----BEGIN ").length - 1 !== blocks.length) {
    throw new Error(`parse ${what}: the file is not PEM`);
  }
  return blocks;
}

/** Parses one DER certificate, refusing bytes after it. */
function parseCertificate(der: Buffer): X509Certificate {
  let cert: X509Certificate;
  try {
    cert = new X509Certificate(der);
  } catch {
    throw new Error("not an X.509 certificate");
  }
  if (!cert.raw.equals(der)) {
    throw new Error("bytes follow the certificate");
  }
  return cert;
}

/** The PEM labels of the private keys the client reads, and their encodings. */
const KEY_TYPES: ReadonlyMap<string, "pkcs8" | "sec1" | "pkcs1"> = new Map([
  ["PRIVATE KEY", "pkcs8"],
  ["EC PRIVATE KEY", "sec1"],
  ["RSA PRIVATE KEY", "pkcs1"],
]);

/** The public-key algorithms of a leaf the client presents: RSA, ECDSA and Ed25519. */
const LEAF_KEY_TYPES: ReadonlySet<string> = new Set(["rsa", "ec", "ed25519"]);

/** Reports whether a certificate's public key is RSA, ECDSA or Ed25519. */
function hasUsablePublicKey(cert: X509Certificate): boolean {
  try {
    return LEAF_KEY_TYPES.has(cert.publicKey.asymmetricKeyType ?? "");
  } catch {
    return false;
  }
}

/** Reports whether a PEM label is a key block's: `PRIVATE KEY`, or a type that ends with ` PRIVATE KEY`. */
function isKeyLabel(label: string): boolean {
  return label === "PRIVATE KEY" || label.endsWith(" PRIVATE KEY");
}

/** Returns the private key of a PEM block, or `undefined` for a key the client cannot read. */
function privateKey(block: PemBlock): KeyObject | undefined {
  const type = KEY_TYPES.get(block.label);
  if (type === undefined) {
    return undefined;
  }
  try {
    return createPrivateKey({ key: block.der, format: "der", type });
  } catch {
    return undefined;
  }
}

/**
 * Parses a PEM certificate chain and its key. Every certificate of the chain
 * is parsed, because a chain the server cannot parse fails every handshake,
 * and the key must be the leaf's. Every refusal is a fixed text that holds no
 * byte of the material.
 */
export function parseIdentity(certText: string, keyText: string): Identity {
  const certBlocks = pemBlocks(certText, "the certificate").filter((b) => b.label === "CERTIFICATE");
  if (certBlocks.length === 0) {
    throw new Error("parse the certificate: no certificate found");
  }
  const chain = certBlocks.map((block, i) => {
    try {
      return parseCertificate(block.der);
    } catch (err) {
      throw new Error(`parse certificate ${i + 1} of the chain: ${(err as Error).message}`);
    }
  });
  const leaf = chain[0] as X509Certificate;
  if (!hasUsablePublicKey(leaf)) {
    throw new Error("parse certificate 1 of the chain: a public key of a type this SDK cannot use");
  }
  const keyBlock = pemBlocks(keyText, "the key").find((b) => isKeyLabel(b.label));
  if (keyBlock === undefined) {
    throw new Error("parse the key: the file holds no PEM private key");
  }
  const key = privateKey(keyBlock);
  if (key === undefined) {
    throw new Error("parse the key: a key of a type this SDK cannot use");
  }
  if (!leaf.checkPrivateKey(key)) {
    throw new Error("the key is not the certificate's");
  }
  return {
    certPem: chain.map((cert) => cert.toString()).join(""),
    keyPem: key.export({ type: "pkcs8", format: "pem" }).toString(),
    chain: chain.map((cert) => cert.raw),
    notBefore: leaf.validFromDate,
    notAfter: leaf.validToDate,
  };
}

/**
 * Returns the certificates of a PEM CA bundle, as PEM. Every CERTIFICATE
 * block must parse; blocks of other types are skipped. A bundle without a
 * certificate is refused, so that a truncated file never selects another
 * trust store.
 */
export function parseCaBundle(text: string): string[] {
  const certs = pemBlocks(text, "the CA bundle")
    .filter((b) => b.label === "CERTIFICATE")
    .map((block) => {
      try {
        return parseCertificate(block.der).toString();
      } catch (err) {
        throw new Error(`parse the CA bundle: ${(err as Error).message}`);
      }
    });
  if (certs.length === 0) {
    throw new Error("the CA bundle holds no certificate");
  }
  return certs;
}

/**
 * Returns the options of a connection's TLS context: TLS 1.3 only, the key
 * exchange groups of KEY_EXCHANGE_GROUPS, the client's certificate and key,
 * and the deployment's CA bundle.
 */
export function contextOptions(identity: Identity, ca: readonly string[]): tls.SecureContextOptions {
  return {
    minVersion: "TLSv1.3",
    ecdhCurve: KEY_EXCHANGE_GROUPS,
    ca: [...ca],
    cert: identity.certPem,
    key: identity.keyPem,
  };
}

/**
 * Returns the credentials of a channel: a TLS context, and the SDK's own
 * check of the server's certificate in place of Node.js's, against the
 * verification name. The name that grpc-js passes to the check, the TLS
 * server name without its trailing dots, is not used.
 */
export function channelCredentials(context: SecureContext, verificationName: string): ChannelCredentials {
  return credentials.createFromSecureContext(context, {
    checkServerIdentity: (_serverName: string, cert: PeerCertificate) => checkServerIdentity(verificationName, cert),
  });
}

/**
 * Returns the TLS context of a connection: TLS 1.3 only, the key exchange
 * groups of KEY_EXCHANGE_GROUPS, the client's certificate and key, and the
 * deployment's CA bundle as the only trust store. A Node.js whose OpenSSL
 * cannot offer X25519MLKEM768 is refused, so that the post-quantum key
 * exchange is always offered first.
 */
export function secureContext(identity: Identity, ca: readonly string[]): SecureContext {
  try {
    return tls.createSecureContext(contextOptions(identity, ca));
  } catch {
    try {
      tls.createSecureContext({ minVersion: "TLSv1.3", ecdhCurve: KEY_EXCHANGE_GROUPS });
    } catch {
      throw new Error(
        `the TLS library of this Node.js, OpenSSL ${process.versions.openssl}, cannot offer the key exchange ` +
          "X25519MLKEM768: an official release build of Node.js 24.5.0 or later, or a build linked to OpenSSL 3.5 " +
          "or later, offers it",
      );
    }
    throw new Error("the TLS library refused the certificate, its key or the CA bundle");
  }
}

/**
 * Refuses a certificate outside its validity period, naming the file by the
 * name given.
 */
export function checkDates(identity: Identity, name: string, now = new Date()): void {
  if (now < identity.notBefore) {
    throw new Error(`${name} is not valid until ${identity.notBefore.toISOString()}`);
  }
  if (now > identity.notAfter) {
    throw new Error(`${name} expired at ${identity.notAfter.toISOString()}`);
  }
}

/** Reports whether two chains hold the same certificates, whatever their PEM encoding. */
export function sameChain(a: readonly Buffer[], b: readonly Buffer[]): boolean {
  return a.length === b.length && a.every((der, i) => der.equals(b[i] as Buffer));
}

/**
 * Verifies the server's certificate after its chain is verified against the
 * CA bundle: the verification name against the subject alternative names
 * only, never the common name, and then the server's Ydentifi identity,
 * exactly one URI name of the form spiffe://<trust domain>/server/<name>.
 */
export function checkServerIdentity(verificationName: string, cert: PeerCertificate): Error | undefined {
  const names = parseAltNames(cert.subjectaltname ?? "");
  if (names === undefined) {
    return new Error("the server's certificate has subject alternative names this client cannot read");
  }
  if (!namesServer(verificationName, names)) {
    return new Error(`the server's certificate does not name ${JSON.stringify(verificationName)}`);
  }
  const uris = names.filter((n) => n.type === "URI");
  if (uris.length !== 1 || !isServerId(uris[0]?.value ?? "")) {
    return new Error(
      "the server's certificate does not name a Ydentifi server (spiffe://<trust domain>/server/<name>)",
    );
  }
  return undefined;
}

/**
 * Reports whether a certificate's subject alternative names name the
 * verification name. An IP address, which may be in brackets when it is an
 * IPv6 address, is compared as an address with the IP addresses only; any
 * other name with the DNS names only.
 */
function namesServer(verificationName: string, names: readonly AltName[]): boolean {
  const bracketed = verificationName.startsWith("[") && verificationName.endsWith("]");
  const inner = bracketed ? verificationName.slice(1, -1) : verificationName;
  const address = bracketed && isIP(inner) !== 6 ? undefined : ipAddressBytes(inner);
  if (address !== undefined) {
    return names.some((n) => n.type === "IP Address" && ipAddressBytes(n.value)?.equals(address) === true);
  }
  return names.some((n) => n.type === "DNS" && matchesDnsName(verificationName, n.value));
}

/**
 * Reports whether a DNS name of a certificate matches a verification name.
 * ASCII letters compare without regard to case, and one trailing dot of the
 * verification name is ignored. A leftmost label `*` of the certificate's
 * name matches any one label; a `*` anywhere else is compared as a
 * character.
 */
export function matchesDnsName(verificationName: string, certName: string): boolean {
  const name = asciiLowerCase(verificationName.endsWith(".") ? verificationName.slice(0, -1) : verificationName);
  const pattern = asciiLowerCase(certName);
  if (name === "" || pattern === "") {
    return false;
  }
  const nameLabels = name.split(".");
  const patternLabels = pattern.split(".");
  if (nameLabels.length !== patternLabels.length) {
    return false;
  }
  return patternLabels.every(
    (label, i) => label === nameLabels[i] || (i === 0 && label === "*" && nameLabels[0] !== ""),
  );
}

function asciiLowerCase(text: string): string {
  return text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

/**
 * Returns the 16 bytes of an IP address, an IPv4 address as its IPv4-mapped
 * IPv6 address, so that the two forms of one IPv4 address are equal, as Go
 * compares them; or `undefined` for any other text, an IPv6 address with a
 * zone included. Node.js writes an IPv6 address of a certificate as eight
 * groups of hexadecimal digits.
 */
export function ipAddressBytes(text: string): Buffer | undefined {
  const family = isIP(text);
  if (family === 4) {
    return Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, ...text.split(".").map(Number)]);
  }
  if (family !== 6 || text.includes("%")) {
    return undefined;
  }
  // An IPv4 address at the end stands for the last two groups.
  let groupsText = text;
  const lastColon = text.lastIndexOf(":");
  if (text.includes(".", lastColon)) {
    const octets = text.slice(lastColon + 1).split(".").map(Number);
    const high = ((octets[0] ?? 0) << 8) | (octets[1] ?? 0);
    const low = ((octets[2] ?? 0) << 8) | (octets[3] ?? 0);
    groupsText = `${text.slice(0, lastColon + 1)}${high.toString(16)}:${low.toString(16)}`;
  }
  // `::` stands for as many groups of zeros as the address lacks.
  const [head = "", tail] = groupsText.split("::");
  const headGroups = head === "" ? [] : head.split(":");
  const tailGroups = tail === undefined || tail === "" ? [] : tail.split(":");
  const zeros: string[] = tail === undefined ? [] : new Array<string>(8 - headGroups.length - tailGroups.length).fill("0");
  const bytes = Buffer.alloc(16);
  [...headGroups, ...zeros, ...tailGroups].forEach((group, i) => {
    bytes.writeUInt16BE(Number.parseInt(group, 16), i * 2);
  });
  return bytes;
}

/** A subject alternative name: its type, such as DNS or URI, and its value. */
export interface AltName {
  type: string;
  value: string;
}

/**
 * Parses the subject alternative names of a certificate as Node.js writes
 * them: entries such as `DNS:localhost`, separated by a comma and a space,
 * whose value is a JSON string literal when it holds a character that would
 * make the list ambiguous, such as a comma. Returns `undefined` for a text in
 * any other form.
 */
export function parseAltNames(text: string): AltName[] | undefined {
  const names: AltName[] = [];
  let i = 0;
  while (i < text.length) {
    const colon = text.indexOf(":", i);
    if (colon < 0) {
      return undefined;
    }
    const type = text.slice(i, colon);
    i = colon + 1;
    let value: string;
    if (text[i] === '"') {
      let end = i + 1;
      while (end < text.length && text[end] !== '"') {
        end += text[end] === "\\" ? 2 : 1;
      }
      if (end >= text.length) {
        return undefined;
      }
      try {
        value = JSON.parse(text.slice(i, end + 1)) as string;
      } catch {
        return undefined;
      }
      i = end + 1;
    } else {
      const end = text.indexOf(", ", i);
      value = text.slice(i, end < 0 ? text.length : end);
      i = end < 0 ? text.length : end;
    }
    names.push({ type, value });
    if (i < text.length) {
      if (!text.startsWith(", ", i)) {
        return undefined;
      }
      i += 2;
    }
  }
  return names;
}

/**
 * Reports whether a URI is spiffe://<trust domain>/server/<name> under the
 * SPIFFE ID character rules: a trust domain of lowercase letters, digits,
 * dots, dashes and underscores; a name of one segment of letters, digits,
 * dots, dashes and underscores, other than `.` and `..`; and nothing else, so
 * a port, userinfo, a query, a fragment and percent-encoding are refused. The
 * scheme is matched without regard to case and an empty fragment is dropped,
 * as a URL parser reads them. Any trust domain is accepted: the CA bundle and
 * the host name tell deployments apart.
 */
export function isServerId(uri: string): boolean {
  const scheme = "spiffe://";
  const text = uri.endsWith("#") ? uri.slice(0, -1) : uri;
  if (text.slice(0, scheme.length).toLowerCase() !== scheme) {
    return false;
  }
  const rest = text.slice(scheme.length);
  const at = rest.indexOf("/server/");
  if (at < 0) {
    return false;
  }
  const trustDomain = rest.slice(0, at);
  const name = rest.slice(at + "/server/".length);
  return /^[a-z0-9._-]+$/.test(trustDomain) && /^[A-Za-z0-9._-]+$/.test(name) && name !== "." && name !== "..";
}
