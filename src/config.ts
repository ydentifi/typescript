// The rules of a client's configuration: its options and environment
// variables, the server address and the TLS verification name derived from
// it, and the files of the TLS material.

import { readFileSync, statSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { isIP } from "node:net";
import { basename, resolve } from "node:path";
import type { SecureContext } from "node:tls";
import { getSystemErrorMessage } from "node:util";

import type { ChannelOptions } from "@grpc/grpc-js";

import { ConfigurationError } from "./errors.js";
import { type Identity, parseCaBundle, parseIdentity, secureContext } from "./tls.js";
import { VERSION } from "./version.js";

/**
 * The settings of a client. Each setting that is not given is read from the
 * environment variable that the README names; a setting takes precedence
 * over its variable. A setting that is `undefined` or `null` is not given,
 * except `timeout`, which `null` sets to no limit.
 */
export interface ClientOptions {
  /**
   * The server's address: a host with an optional port, with an IPv6 address
   * in brackets, such as `auth.example.com:443` or `[2001:db8::1]:443`. An
   * address without a port means port 443. It takes precedence over
   * `YDFI_SERVER_ADDR`; an empty address is refused, never replaced by the
   * variable.
   */
  serverAddr?: string | null | undefined;
  /**
   * The name that the server's certificate is verified against, which is
   * also sent as the TLS server name without its trailing dots: a DNS name of
   * ASCII letters, digits and hyphens with at most one trailing dot, an IPv4
   * address, or an IPv6 address, which may be in brackets. Any other name is
   * refused. It is required when the address is an IP address. Without it,
   * the name is the address's host in lower case. It takes precedence over
   * `YDFI_SERVER_NAME`; an empty name is the same as none.
   */
  serverName?: string | null | undefined;
  /**
   * The file of the relying party's certificate chain, in PEM, given with
   * `keyPath`. The client reads both files again before a call, at most once
   * in 60 seconds: a valid pair written to them is presented on a new
   * channel from that call onwards. A connection that gRPC opens again
   * on its own presents the pair in use. A pair that cannot be read, does not
   * parse or is outside its validity period is not used, and the refusal is
   * written once to `logger`. Each file is to be replaced atomically, by a
   * rename. A non-empty path takes precedence over `YDFI_TLS_CERT_PATH` and
   * `YDFI_TLS_KEY_PATH`, and is refused together with `certPem`.
   */
  certPath?: string | null | undefined;
  /**
   * The file of the relying party's private key, in PEM, read with
   * `certPath`. Without `certPath` it is ignored, and a `certPath` given
   * without it is refused.
   */
  keyPath?: string | null | undefined;
  /**
   * The relying party's certificate chain as PEM, given with `keyPem` and
   * used for the client's lifetime. The bytes are copied. PEM given empty is
   * given, and is refused as holding no certificate.
   */
  certPem?: string | Uint8Array | null | undefined;
  /**
   * The relying party's private key as PEM, read with `certPem`. Without
   * `certPem` it is ignored.
   */
  keyPem?: string | Uint8Array | null | undefined;
  /**
   * The file of the deployment's CA bundle that verifies the server, in PEM.
   * It takes precedence over `YDFI_TLS_CA_PATH`, and is refused together with
   * `caPem`.
   */
  caPath?: string | null | undefined;
  /** The deployment's CA bundle that verifies the server, as PEM. The bytes are copied. */
  caPem?: string | Uint8Array | null | undefined;
  /**
   * The gRPC user agent. The default, which the empty string also selects, is
   * `ydentifi-typescript/` followed by {@link VERSION}; the gRPC library adds
   * its own name after it.
   */
  userAgent?: string | null | undefined;
  /** HTTP/2 keepalive pings, which are off unless set. */
  keepalive?: KeepaliveOptions | null | undefined;
  /**
   * The timeout of each call that is not a stream, in milliseconds: 30000,
   * the server's own limit, unless set; `null` sets no limit. A stream has no
   * timeout unless its own call options set one.
   */
  timeout?: number | null | undefined;
  /**
   * The logger of the client's warnings, which are the refusals of the
   * certificate files read again; `console` is one. The client writes no
   * other record. Unless set, each warning is emitted as a process warning of
   * the type `YdentifiWarning`.
   */
  logger?: Logger | null | undefined;
}

/**
 * HTTP/2 keepalive pings, for a connection that a NAT or a load balancer may
 * otherwise drop while it is idle. The server closes a connection that pings
 * more often than its policy allows.
 */
export interface KeepaliveOptions {
  /**
   * The milliseconds without traffic, while a call is open, after which a
   * ping is sent. An interval below 10000, a negative one included, is
   * raised to 10000. An interval above 2147483647, the longest timer of
   * Node.js, is lowered to it.
   */
  interval: number;
  /**
   * The milliseconds to wait for the ping's answer before the connection is
   * closed: 20000 when absent or 0. A wait above 2147483647 is lowered to it.
   */
  timeout?: number | null | undefined;
}

/** A logger of warnings, such as `console`. */
export interface Logger {
  /** Writes one warning. */
  warn(message: string): void;
}

/** A configuration checked and resolved, as the client uses it. */
export interface Config {
  /** The gRPC target: the dns scheme, the host and the port. */
  readonly target: string;
  /** The name the server's certificate is verified against. */
  readonly verificationName: string;
  /** The certificate and key read at construction. */
  readonly identity: Identity;
  /** The absolute paths of the certificate's files, when it is given as files. */
  readonly files: { readonly certPath: string; readonly keyPath: string } | undefined;
  /** The certificates of the CA bundle, as PEM. */
  readonly ca: readonly string[];
  /** The TLS context of the certificate read at construction. */
  readonly context: SecureContext;
  readonly channelOptions: ChannelOptions;
  /** The timeout of each call that is not a stream, in milliseconds, or `null` for none. */
  readonly timeout: number | null;
  /** The logger of the warnings, or `undefined` for process warnings. */
  readonly logger: Logger | undefined;
}

/** The timeout of a call unless the client's options set another: the server's own limit. */
export const DEFAULT_TIMEOUT = 30_000;

/** The port of an address that names none. */
const DEFAULT_PORT = 443;

/** The shortest keepalive interval; a shorter one is raised to it, as gRPC raises it. */
const MIN_KEEPALIVE_INTERVAL = 10_000;

/** The keepalive timeout that an absent or zero timeout selects. */
const DEFAULT_KEEPALIVE_TIMEOUT = 20_000;

/**
 * The longest delay of a Node.js timer, which runs a longer one after 1
 * millisecond. It is also the longest keepalive interval or timeout.
 */
export const MAX_TIMER = 2_147_483_647;

/** The environment variables a client reads. */
export interface Environment {
  readonly [name: string]: string | undefined;
}

/**
 * Checks the options, fills what they leave unset from the environment, and
 * reads and parses the TLS material. Every refusal is a ConfigurationError.
 */
export function resolveConfig(given: ClientOptions | null | undefined, env: Environment): Config {
  if (given !== undefined && given !== null && typeof given !== "object") {
    throw new ConfigurationError("the options are not an object");
  }
  const options: ClientOptions = given ?? {};
  // The certificate is given as files by a non-empty certificate path, and as
  // PEM by certificate PEM, which is given even when empty; a key given
  // without its certificate is ignored. An empty CA path is not given.
  const certPath = nonEmpty(optionalString("certPath", options.certPath));
  const keyPath = optionalString("keyPath", options.keyPath);
  const certPem = optionalPem("certPem", options.certPem);
  const keyPem = optionalPem("keyPem", options.keyPem);
  const caPath = nonEmpty(optionalString("caPath", options.caPath));
  const caPem = optionalPem("caPem", options.caPem);
  if (certPem !== undefined && certPath !== undefined) {
    throw new ConfigurationError("the certificate is given both as files and as PEM");
  }
  if (caPem !== undefined && caPath !== undefined) {
    throw new ConfigurationError("the CA bundle is given both as a file and as PEM");
  }
  const serverAddr = optionalString("serverAddr", options.serverAddr);
  if (serverAddr === "") {
    throw new ConfigurationError("serverAddr was given an empty address");
  }
  const addr = serverAddr ?? variable(env, "YDFI_SERVER_ADDR");
  const serverName = nonEmpty(optionalString("serverName", options.serverName)) ?? variable(env, "YDFI_SERVER_NAME");
  if (addr === undefined) {
    throw new ConfigurationError("a server address is required (YDFI_SERVER_ADDR or serverAddr)");
  }
  const address = parseAddress(addr, serverName);

  let files: Config["files"];
  let identity: Identity;
  if (certPem !== undefined) {
    identity = configured(() => parseIdentity(certPem, keyPem ?? ""));
  } else {
    const paths = certificatePaths(certPath, keyPath, env);
    // The certificate file is read, then the key file. A certificate path
    // without a key path is refused once the certificate file is read.
    identity = configured(() => {
      const certText = readFileText(paths.certPath);
      if (paths.keyPath === "") {
        throw new ConfigurationError(
          "certPath is given without keyPath; the two are given together, and YDFI_TLS_KEY_PATH is not read when certPath is given",
        );
      }
      return parseIdentity(certText, readFileText(paths.keyPath));
    });
    // Absolute paths name the same files after a change of working directory.
    files = { certPath: resolve(paths.certPath), keyPath: resolve(paths.keyPath) };
  }

  let caText: string;
  if (caPath !== undefined) {
    caText = configured(() => readFileText(caPath));
  } else if (caPem !== undefined) {
    caText = caPem;
  } else {
    const envCa = variable(env, "YDFI_TLS_CA_PATH");
    // The server's certificate comes from the deployment's own CA, so its
    // bundle is required: a public trust store would trust any server that a
    // public CA names for the host.
    if (envCa === undefined) {
      throw new ConfigurationError("the deployment's CA bundle is required (YDFI_TLS_CA_PATH, caPath or caPem)");
    }
    caText = configured(() => readFileText(envCa));
  }
  const ca = configured(() => parseCaBundle(caText));
  const context = configured(() => secureContext(identity, ca));

  const tlsServerName = withoutTrailingDots(address.verificationName);
  const channelOptions: ChannelOptions = {
    // The TLS server name. The server's certificate is verified against the
    // verification name itself, by the check that the channel's credentials
    // bind to it. grpc-js sends an IP address as the TLS server name too,
    // which RFC 6066 does not permit and Go's TLS client does not do; its
    // public API has no setting that sends none. An empty name, which a host
    // of dots alone gives, is ignored by grpc-js, which then sends the
    // target's host.
    "grpc.ssl_target_name_override": tlsServerName,
    "grpc.primary_user_agent": userAgent(options.userAgent),
    // A service config from name resolution, such as a DNS TXT record, could
    // set a retry policy, and the client would send a call again on its own.
    "grpc.service_config_disable_resolution": 1,
  };
  if (options.keepalive !== undefined && options.keepalive !== null) {
    const { interval, timeout } = keepalive(options.keepalive);
    channelOptions["grpc.keepalive_time_ms"] = interval;
    channelOptions["grpc.keepalive_timeout_ms"] = timeout;
    channelOptions["grpc.keepalive_permit_without_calls"] = 0;
  }
  return {
    target: `dns:///${address.host.includes(":") ? `[${address.host}]` : address.host}:${address.port}`,
    verificationName: address.verificationName,
    identity,
    files,
    ca,
    context,
    channelOptions,
    timeout: callTimeout(options.timeout),
    logger: optionalLogger(options.logger),
  };
}

/**
 * The paths of the certificate given as files: the paths given when the
 * certificate path is given, with an empty key path when the key path is
 * not; otherwise `YDFI_TLS_CERT_PATH` and `YDFI_TLS_KEY_PATH`, used only
 * together. One variable set without the other is refused, and the error
 * names the one that is missing.
 */
function certificatePaths(
  certPath: string | undefined,
  keyPath: string | undefined,
  env: Environment,
): { certPath: string; keyPath: string } {
  if (certPath !== undefined) {
    return { certPath, keyPath: keyPath ?? "" };
  }
  const envCert = variable(env, "YDFI_TLS_CERT_PATH");
  const envKey = variable(env, "YDFI_TLS_KEY_PATH");
  if (envCert !== undefined && envKey === undefined) {
    throw new ConfigurationError(
      "a certificate and key are required: YDFI_TLS_CERT_PATH is set without YDFI_TLS_KEY_PATH, and the two are used together",
    );
  }
  if (envCert === undefined && envKey !== undefined) {
    throw new ConfigurationError(
      "a certificate and key are required: YDFI_TLS_KEY_PATH is set without YDFI_TLS_CERT_PATH, and the two are used together",
    );
  }
  if (envCert === undefined || envKey === undefined) {
    throw new ConfigurationError(
      "a certificate and key are required (YDFI_TLS_CERT_PATH and YDFI_TLS_KEY_PATH, certPath and keyPath, or certPem and keyPem)",
    );
  }
  return { certPath: envCert, keyPath: envKey };
}

/** A server address, checked and split. */
export interface Address {
  /** The host, without brackets: a name, an IPv4 address, or an IPv6 address with an optional zone. */
  readonly host: string;
  readonly port: number;
  /** The name the server's certificate is verified against, also sent as the TLS server name. */
  readonly verificationName: string;
}

/**
 * The characters that refuse an address: `/ ? # @`, and every character with
 * the Unicode White_Space property.
 */
const ADDRESS_REFUSED = /[/?#@\u0009-\u000d\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/u;

/** The three shapes of an address: `[host]:port`, `host:port` and `host`. */
const BRACKETED_SHAPE = /^\[([^[\]]*)\]:([^:[\]]*)$/;
const HOST_PORT_SHAPE = /^([^:[\]]*):([^:[\]]*)$/;
const HOST_SHAPE = /^([^:[\]]+)$/;

/**
 * A DNS name: labels of 1 to 63 ASCII letters, digits and hyphens, neither
 * beginning nor ending with a hyphen, separated by dots, with at most one
 * trailing dot.
 */
const DNS_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.?$/;

/** A last label that some resolvers read as part of an IPv4 address. */
const NUMERIC_LABEL = /^(?:[0-9]+|0[xX][0-9A-Fa-f]*)$/;

/** The longest DNS name, a trailing dot included. */
const MAX_DNS_NAME = 253;

/**
 * Checks a server address and derives the TLS verification name.
 *
 * The address is refused when it is empty or holds any of `/ ? # @` or
 * white space. It is split into a host and a port in one of three shapes
 * only: `[v6]:port`, where v6 is an IPv6 address with an optional zone,
 * `host:port` with one colon, or a host with no colon. A port is ASCII
 * decimal digits with a value from 1 to 65535. A host that is an IP address
 * requires a server name. A server name is a DNS name, an IPv4 address or an
 * IPv6 address, which may be in brackets, and is then the name as given; for
 * a host that is not an IP address, the name is otherwise the host in lower
 * case.
 */
export function parseAddress(addr: string, serverName: string | undefined): Address {
  const notHostPort = () =>
    new ConfigurationError(`the server address ${JSON.stringify(addr)} is not a host with an optional port`);
  if (addr === "" || ADDRESS_REFUSED.test(addr)) {
    throw notHostPort();
  }
  const bracketed = BRACKETED_SHAPE.exec(addr);
  const shape = bracketed ?? HOST_PORT_SHAPE.exec(addr) ?? HOST_SHAPE.exec(addr);
  if (shape === null) {
    throw notHostPort();
  }
  const host = shape[1] ?? "";
  const port = shape[2];
  let portNumber = DEFAULT_PORT;
  if (port !== undefined) {
    const parsed = parsePort(port);
    if (parsed === undefined) {
      throw new ConfigurationError(
        `the server address ${JSON.stringify(addr)} has the port ${JSON.stringify(port)}; a port is a number from 1 to 65535`,
      );
    }
    portNumber = parsed;
  }
  if (bracketed !== null && !isZonedIPv6(host)) {
    throw new ConfigurationError(
      `the server address ${JSON.stringify(addr)} holds ${JSON.stringify(host)} in brackets, which is not an IPv6 address`,
    );
  }
  if (host === "") {
    throw new ConfigurationError(`the server address ${JSON.stringify(addr)} names no host`);
  }
  const name = serverName === "" ? undefined : serverName;
  if (name === undefined && (bracketed !== null || isIP(host) === 4)) {
    throw new ConfigurationError(
      `the server address ${JSON.stringify(addr)} is an IP address; a server name is required (YDFI_SERVER_NAME or serverName)`,
    );
  }
  if (name !== undefined && !isVerificationName(name)) {
    throw new ConfigurationError(`the server name ${JSON.stringify(name)} is not a DNS name or an IP address`);
  }
  return { host, port: portNumber, verificationName: name ?? simpleLowerCase(host) };
}

/** Reports whether a host is an IPv6 address, optionally followed by `%` and a zone of one or more characters. */
function isZonedIPv6(host: string): boolean {
  const percent = host.indexOf("%");
  if (percent < 0) {
    return isIP(host) === 6;
  }
  return percent < host.length - 1 && isIP(host.slice(0, percent)) === 6;
}

/**
 * Reports whether a server name is a DNS name whose last label is not
 * numeric, at most 253 octets long, an IPv4 address in dotted decimal, or an
 * IPv6 address without a zone, optionally in brackets.
 */
function isVerificationName(name: string): boolean {
  if (name.startsWith("[") && name.endsWith("]")) {
    const inner = name.slice(1, -1);
    return isIP(inner) === 6 && !inner.includes("%");
  }
  const family = isIP(name);
  if (family === 4) {
    return true;
  }
  if (family === 6) {
    return !name.includes("%");
  }
  if (name.length > MAX_DNS_NAME || !DNS_NAME.test(name)) {
    return false;
  }
  const labels = (name.endsWith(".") ? name.slice(0, -1) : name).split(".");
  return !NUMERIC_LABEL.test(labels[labels.length - 1] ?? "");
}

/**
 * Maps each character to its Unicode simple lowercase mapping. A character
 * alone is lower-cased without the context of the final sigma; U+0130 is
 * the one character whose full mapping, which `toLowerCase` applies,
 * differs from its simple mapping.
 */
function simpleLowerCase(text: string): string {
  let lower = "";
  for (const char of text) {
    lower += char === "\u0130" ? "i" : char.toLowerCase();
  }
  return lower;
}

/** Parses a port: ASCII decimal digits, leading zeros allowed, with a value from 1 to 65535. */
export function parsePort(text: string): number | undefined {
  if (!/^[0-9]+$/.test(text)) {
    return undefined;
  }
  const digits = text.replace(/^0+/, "");
  if (digits.length === 0 || digits.length > 5) {
    return undefined;
  }
  const port = Number(digits);
  return port <= 65535 ? port : undefined;
}

/**
 * The name a client sends as the TLS server name: the verification name
 * without its trailing dots, as Go's TLS client sends it, since a server name
 * that ends in a dot is refused by the server.
 */
function withoutTrailingDots(name: string): string {
  // A loop from the end, whose time is linear in the length of the name.
  let end = name.length;
  while (end > 0 && name[end - 1] === ".") {
    end--;
  }
  return name.slice(0, end);
}

/** The user agent a client sends: the one given, or `ydentifi-typescript/` and the version. */
function userAgent(value: unknown): string {
  const given = optionalString("userAgent", value);
  if (given === undefined || given === "") {
    return `ydentifi-typescript/${VERSION}`;
  }
  // An HTTP/2 header value of visible ASCII and spaces only.
  if (!/^[\x20-\x7e]*$/.test(given)) {
    throw new ConfigurationError("userAgent holds a character that an HTTP header cannot carry");
  }
  return given;
}

/**
 * The keepalive interval and timeout a client uses: an interval below 10
 * seconds, a negative one included, is raised to it, and an absent or zero
 * timeout selects 20 seconds. An interval or timeout longer than the longest
 * Node.js timer is lowered to it.
 */
function keepalive(value: KeepaliveOptions): { interval: number; timeout: number } {
  if (typeof value !== "object" || value === null) {
    throw new ConfigurationError("keepalive is not an object");
  }
  if (typeof value.interval !== "number" || !Number.isFinite(value.interval)) {
    throw new ConfigurationError("keepalive.interval is not a number of milliseconds");
  }
  const interval = Math.min(Math.max(value.interval, MIN_KEEPALIVE_INTERVAL), MAX_TIMER);
  const timeout = value.timeout === undefined || value.timeout === null ? 0 : milliseconds("keepalive.timeout", value.timeout);
  return {
    interval,
    timeout: timeout === 0 ? DEFAULT_KEEPALIVE_TIMEOUT : Math.min(timeout, MAX_TIMER),
  };
}

/** The logger of the warnings: an object with a `warn` method, or `undefined` when absent. */
function optionalLogger(value: unknown): Logger | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "object" || typeof (value as Partial<Logger>).warn !== "function") {
    throw new ConfigurationError("logger is not an object with a warn method");
  }
  return value as Logger;
}

/** The timeout of each call that is not a stream: the default when absent, `null` for none. */
function callTimeout(value: unknown): number | null {
  if (value === undefined) {
    return DEFAULT_TIMEOUT;
  }
  if (value === null) {
    return null;
  }
  return milliseconds("timeout", value);
}

/** Checks a count of milliseconds: a finite number, 0 or more. */
function milliseconds(name: string, value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new ConfigurationError(`${name} is not a number of milliseconds, 0 or more`);
  }
  return value;
}

function optionalString(name: string, value: unknown): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value === "string") {
    return value;
  }
  throw new ConfigurationError(`${name} is not a string`);
}

/** Reads PEM given as text or bytes; bytes are decoded as UTF-8 into a string of their own. */
function optionalPem(name: string, value: unknown): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value === "string") {
    return value;
  }
  if (value instanceof Uint8Array) {
    return Buffer.from(value).toString("utf8");
  }
  throw new ConfigurationError(`${name} is not a string or a Uint8Array`);
}

function nonEmpty(value: string | undefined): string | undefined {
  return value === "" ? undefined : value;
}

/** Reads an environment variable; an empty one is the same as one not set. */
function variable(env: Environment, name: string): string | undefined {
  return nonEmpty(env[name]);
}

/** Runs a step of the configuration, turning its error into a ConfigurationError. */
function configured<T>(step: () => T): T {
  try {
    return step();
  } catch (err) {
    if (err instanceof ConfigurationError) {
      throw err;
    }
    throw new ConfigurationError((err as Error).message);
  }
}

/**
 * Reads a regular file as text. A path that names anything else, such as a
 * FIFO or a directory, is refused before it is opened, since the read of a
 * FIFO waits for a writer. A symbolic link is followed. An error names the
 * file by its base name only.
 */
export function readFileText(path: string): string {
  try {
    if (!statSync(path).isFile()) {
      throw new Error(`read ${baseName(path)}: not a regular file`);
    }
    return readFileSync(path, "utf8");
  } catch (err) {
    throw fileError(path, err);
  }
}

/** Reads a regular file as text, as readFileText does, without blocking the event loop. */
export async function readFileTextAsync(path: string): Promise<string> {
  try {
    if (!(await stat(path)).isFile()) {
      throw new Error(`read ${baseName(path)}: not a regular file`);
    }
    return await readFile(path, "utf8");
  } catch (err) {
    throw fileError(path, err);
  }
}

/** The last component of a path, so that no directory reaches an error or a warning. */
export function baseName(path: string): string {
  return basename(path) || (path.startsWith("/") ? "/" : ".");
}

/**
 * The error of a file that cannot be read: its base name and the operating
 * system's reason, without the path that Node.js puts in its own message.
 */
function fileError(path: string, err: unknown): Error {
  const errno = (err as NodeJS.ErrnoException).errno;
  if (typeof errno === "number") {
    return new Error(`read ${baseName(path)}: ${getSystemErrorMessage(errno)}`);
  }
  return err instanceof Error ? err : new Error(`read ${baseName(path)}: ${String(err)}`);
}
