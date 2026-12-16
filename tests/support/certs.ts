// Certificates for the tests, made with node:crypto alone: a CA and the
// certificates it issues, EC P-256 keys signed with ECDSA and SHA-256, in the
// DER of RFC 5280. One fixed certificate of an SM2 key, made by OpenSSL,
// stands beside them.

import { type KeyObject, generateKeyPairSync, randomBytes, sign } from "node:crypto";

/** A certificate with its key. */
export interface Issued {
  /** The certificate, as PEM. */
  readonly cert: string;
  /** The key, as PKCS #8 PEM. */
  readonly key: string;
  /** The certificate, as DER. */
  readonly der: Buffer;
  readonly privateKey: KeyObject;
}

/** What a certificate says beyond its key. */
export interface CertificateFields {
  commonName?: string;
  ca?: boolean;
  dnsNames?: string[];
  ipAddresses?: string[];
  uris?: string[];
  notBefore?: Date;
  notAfter?: Date;
}

const DAY = 24 * 60 * 60 * 1000;

/** Returns a self-signed CA. */
export function makeCa(commonName = "Test CA"): Issued {
  return makeCertificate({ commonName, ca: true });
}

/**
 * Returns a certificate with a key of its own, issued by `issuer`, or self-signed
 * when no issuer is given. It is valid from a day ago for a year unless the
 * fields say otherwise.
 */
export function makeCertificate(fields: CertificateFields, issuer?: Issued): Issued {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const subject = name(fields.commonName ?? "Test");
  const issuerName = issuer === undefined ? subject : issuerNameOf(issuer.der);
  const signer = issuer?.privateKey ?? privateKey;
  const now = Date.now();
  const extensions = [
    extension("2.5.29.19", true, sequence(...(fields.ca ? [boolean(true)] : []))),
    // keyCertSign and cRLSign for a CA, digitalSignature otherwise.
    extension("2.5.29.15", true, fields.ca ? bitString(Buffer.from([0x06]), 1) : bitString(Buffer.from([0x80]), 7)),
  ];
  const altNames = [
    ...(fields.dnsNames ?? []).map((n) => tlv(0x82, Buffer.from(n, "ascii"))),
    ...(fields.uris ?? []).map((u) => tlv(0x86, Buffer.from(u, "ascii"))),
    // An IPv4 address as its four bytes.
    ...(fields.ipAddresses ?? []).map((ip) => tlv(0x87, Buffer.from(ip.split(".").map(Number)))),
  ];
  if (altNames.length > 0) {
    extensions.push(extension("2.5.29.17", false, sequence(...altNames)));
  }
  const tbs = sequence(
    tlv(0xa0, integer(Buffer.from([2]))),
    integer(randomBytes(16)),
    sequence(oid(ECDSA_SHA256)),
    issuerName,
    sequence(time(fields.notBefore ?? new Date(now - DAY)), time(fields.notAfter ?? new Date(now + 365 * DAY))),
    subject,
    publicKey.export({ type: "spki", format: "der" }),
    tlv(0xa3, sequence(...extensions)),
  );
  const der = sequence(tbs, sequence(oid(ECDSA_SHA256)), bitString(sign("sha256", tbs, signer), 0));
  return {
    cert: toPem("CERTIFICATE", der),
    key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    der,
    privateKey,
  };
}

/** Returns a new EC P-256 key as PKCS #8 PEM. */
export function makeKey(): string {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  return privateKey.export({ type: "pkcs8", format: "pem" }).toString();
}

/** Encodes DER as PEM, in lines of 64 characters. */
export function toPem(label: string, der: Buffer): string {
  const lines = der.toString("base64").match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
}

/**
 * Returns a certificate whose EC public-key OID is replaced by
 * 1.2.840.10045.2.9, an algorithm no library knows: the certificate still
 * parses, but its public key does not.
 */
export function withUnknownKeyType(issued: Issued): string {
  const ecPublicKey = Buffer.from([0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01]);
  const at = issued.der.indexOf(ecPublicKey);
  if (at < 0 || issued.der.indexOf(ecPublicKey, at + 1) >= 0) {
    throw new Error("the certificate does not name the EC public-key OID once");
  }
  const der = Buffer.from(issued.der);
  der[at + ecPublicKey.length - 1] = 0x09;
  return toPem("CERTIFICATE", der);
}

/**
 * A self-signed certificate of an SM2 key, signed with SM2 and SM3, as
 * OpenSSL 3.0 writes it; its private key is not kept. Node.js 24 reads the
 * certificate, and names no type for its public key.
 */
export const SM2_CERTIFICATE = `-----BEGIN CERTIFICATE-----
MIIBdDCCARmgAwIBAgIUICxck6pRpV15XxmHE7HO3ZwXFSMwCgYIKoEcz1UBg3Uw
DzENMAsGA1UEAwwEbGVhZjAeFw0yNjEyMTMxNzMwMjhaFw0zNjEyMTAxNzMwMjha
MA8xDTALBgNVBAMMBGxlYWYwWTATBgcqhkjOPQIBBggqgRzPVQGCLQNCAAQ9M0e5
Ty195AaJaAGqh+FtBPmnAJE0+dJSsSBV6ZKcKhKXFw34tvRefuxaKidWtb9Io2c7
QQPKBiQHkK4eA9u8o1MwUTAdBgNVHQ4EFgQUDRZPJxwJJxEDEoQs0nfO2l8v2M0w
HwYDVR0jBBgwFoAUDRZPJxwJJxEDEoQs0nfO2l8v2M0wDwYDVR0TAQH/BAUwAwEB
/zAKBggqgRzPVQGDdQNJADBGAiEAvPvDRMMfr5Mssd7+ziZPKs94KTbQm64N7j5c
PhyksyICIQCGPNfnt7r7/tggTN1C9QBVlC9utXzdGKIq9i4ZT5AsLg==
-----END CERTIFICATE-----
`;

const ECDSA_SHA256 = "1.2.840.10045.4.3.2";

function name(commonName: string): Buffer {
  return sequence(tlv(0x31, sequence(oid("2.5.4.3"), tlv(0x0c, Buffer.from(commonName, "utf8")))));
}

/** The issuer's subject: the sixth element of its TBSCertificate. */
function issuerNameOf(der: Buffer): Buffer {
  const tbs = elements(der)[0] as Buffer;
  return elements(tbs)[5] as Buffer;
}

/** Splits the contents of a DER constructed value into its elements, each with its tag and length. */
function elements(der: Buffer): Buffer[] {
  const { start, end } = header(der, 0);
  const out: Buffer[] = [];
  for (let at = start; at < end; ) {
    const next = header(der, at).end;
    out.push(der.subarray(at, next));
    at = next;
  }
  return out;
}

/** The bounds of the contents of the DER value at `at`. */
function header(der: Buffer, at: number): { start: number; end: number } {
  const first = der[at + 1] as number;
  if (first < 0x80) {
    return { start: at + 2, end: at + 2 + first };
  }
  const count = first & 0x7f;
  let length = 0;
  for (let i = 0; i < count; i++) {
    length = length * 256 + (der[at + 2 + i] as number);
  }
  return { start: at + 2 + count, end: at + 2 + count + length };
}

function extension(id: string, critical: boolean, value: Buffer): Buffer {
  return sequence(oid(id), ...(critical ? [boolean(true)] : []), tlv(0x04, value));
}

function tlv(tag: number, ...contents: Buffer[]): Buffer {
  const body = Buffer.concat(contents);
  return Buffer.concat([Buffer.from([tag]), length(body.length), body]);
}

function length(n: number): Buffer {
  if (n < 0x80) {
    return Buffer.from([n]);
  }
  const bytes: number[] = [];
  for (let v = n; v > 0; v = Math.floor(v / 256)) {
    bytes.unshift(v % 256);
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function sequence(...contents: Buffer[]): Buffer {
  return tlv(0x30, ...contents);
}

function boolean(value: boolean): Buffer {
  return tlv(0x01, Buffer.from([value ? 0xff : 0x00]));
}

/** A positive INTEGER of big-endian bytes. */
function integer(bytes: Buffer): Buffer {
  let value = bytes;
  while (value.length > 1 && value[0] === 0 && (value[1] as number) < 0x80) {
    value = value.subarray(1);
  }
  if ((value[0] as number) >= 0x80) {
    value = Buffer.concat([Buffer.from([0]), value]);
  }
  return tlv(0x02, value);
}

function bitString(bytes: Buffer, unusedBits: number): Buffer {
  return tlv(0x03, Buffer.from([unusedBits]), bytes);
}

function oid(text: string): Buffer {
  const parts = text.split(".").map(Number);
  const bytes = [(parts[0] as number) * 40 + (parts[1] as number)];
  for (const part of parts.slice(2)) {
    const chunk = [part % 128];
    for (let v = Math.floor(part / 128); v > 0; v = Math.floor(v / 128)) {
      chunk.unshift(0x80 | v % 128);
    }
    bytes.push(...chunk);
  }
  return tlv(0x06, Buffer.from(bytes));
}

/** A UTCTime before 2050 and a GeneralizedTime from 2050, as RFC 5280 requires. */
function time(date: Date): Buffer {
  const digits = date.toISOString().replace(/[-:T]/g, "").slice(0, 14);
  return date.getUTCFullYear() < 2050
    ? tlv(0x17, Buffer.from(`${digits.slice(2)}Z`, "ascii"))
    : tlv(0x18, Buffer.from(`${digits}Z`, "ascii"));
}
