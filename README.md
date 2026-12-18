<p align="center">
  <img src="https://raw.githubusercontent.com/ydentifi/typescript/main/.assets/ydentifi-logo.png" alt="Ydentifi" width="120">
</p>

<h1 align="center">Ydentifi TypeScript Client</h1>

<p align="center">
  <a href="https://nodejs.org"><img src="https://img.shields.io/badge/node-24.5%2B-1BA1C0?style=flat-square" alt="Node.js Version"></a>
  <a href="https://github.com/ydentifi/typescript/releases"><img src="https://img.shields.io/badge/release-v0.2.1-1BA1C0?style=flat-square" alt="Release"></a>
  <a href="#security"><img src="https://img.shields.io/badge/security-scanned%2017%20Dec%202026-2EA043?style=flat-square" alt="Security: scanned 17 Dec 2026"></a>
  <a href="https://ydentifi.io"><img src="https://img.shields.io/badge/ydentifi-identity%20server-1BA1C0?style=flat-square" alt="Ydentifi"></a>
</p>

The TypeScript client for the [Ydentifi](https://ydentifi.io) identity server, for Node.js. A relying party uses it to create anonymous users, to enroll their phones, and to ask them to approve sign-ins and actions. It speaks gRPC over mutual TLS 1.3, with a hybrid post-quantum key exchange (X25519MLKEM768).

```bash
npm install @ydentifi/client
```

Node.js 24.5.0 or later is required, as described under [Requirements](#requirements).

---

## Contents

- [Before the first call](#before-the-first-call)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Requirements](#requirements)
- [Error handling](#error-handling)
- [Limits](#limits)
- [Deadlines and cancellation](#deadlines-and-cancellation)
- [Streams](#streams)
- [Concurrency](#concurrency)
- [Secrets](#secrets)
- [Security](#security)
- [Known departures](#known-departures)
- [API reference](#api-reference)
  - [Users](#users)
    - [createUser](#createuser) · [bulkCreateUsers](#bulkcreateusers) · [getUser](#getuser) · [exportUsers](#exportusers) · [updateUserStatus](#updateuserstatus) · [deleteUser](#deleteuser) · [unlockUserRequestLimits](#unlockuserrequestlimits)
  - [Devices](#devices)
    - [listDevicesForUser](#listdevicesforuser) · [revokeDevice](#revokedevice) · [banDevice](#bandevice) · [unbanDevice](#unbandevice)
  - [Challenges](#challenges)
    - [issueAuthChallenge](#issueauthchallenge) · [awaitChallenge](#awaitchallenge) · [listActiveChallenges](#listactivechallenges) · [submitOfflineAnswer](#submitofflineanswer)
  - [TOTP](#totp)
    - [issueUserTotpEnrollment](#issueusertotpenrollment) · [verifyUserTotp](#verifyusertotp)
  - [Enrollment and recovery](#enrollment-and-recovery)
    - [issueEnrollmentInvite](#issueenrollmentinvite) · [issueRecoveryInvite](#issuerecoveryinvite)
  - [Closing the client](#closing-the-client)
    - [close](#close)
- [Types](#types)
- [Version](#version)
- [Examples](#examples)
- [License](#license)

---

## Before the first call

The client calls a deployment of the Ydentifi server, which is self-hosted. The deployment's operator provides three inputs, and a fourth where it applies:

- **The server's address**: the host and port of its relying-party listener. The server listens on port 50051 unless its configuration sets another; a deployment behind a load balancer may publish another port, such as 443. An address without a port means port 443.
- **The relying party's certificate and private key**, issued by the deployment's certificate authority.
- **The deployment's CA bundle**, with which the client verifies the server.
- **The server's name**, optional: the name the server's certificate is verified against, given with `serverName` or `YDFI_SERVER_NAME` when the certificate does not name the host of the address, as when the address is an IP address.

A wrong CA bundle, server name or client certificate fails the TLS handshake, and the call is rejected with an `UnavailableError`. The error's message is the transport's description of the failure. When the address resolves to more than one IP address, that description can be the network fault of the last address tried, such as an IPv6 address the host cannot reach. The text of an `UnavailableError` that carries no reason, as `String(err)` gives it, therefore ends with a note that the TLS handshake may have failed, whatever the cause: a host name that does not resolve and a refused connection carry the same note. The message itself carries no note, as described under [The properties](#the-properties).

The Ydentifi documentation describes how a deployment is run, in the [Quickstart](https://ydentifi.io/docs/quickstart); how relying-party certificates are issued, under [Certificates & PKI](https://ydentifi.io/docs/certificates); and how relying parties and users are managed, under [Manage RPs & users](https://ydentifi.io/docs/manage). The [documentation](https://ydentifi.io/docs) covers the rest, including the [limits and quotas](https://ydentifi.io/docs/limits).

---

## Quick start

```ts
import { Client } from "@ydentifi/client";

const client = new Client({
  serverAddr: "auth.example.com:443",
  certPath: "/etc/ydentifi/rp.crt",
  keyPath: "/etc/ydentifi/rp.key",
  caPath: "/etc/ydentifi/ca.pem",
});
try {
  const opaqueId = await client.createUser();
  const user = await client.getUser(opaqueId);
  console.log(`${user.opaqueId} is ${user.status}`);
} finally {
  client.close();
}
```

One `Client` is shared by every caller, and closed with `close` once the application has finished with it. The constructor does not connect; the first call does.

When the server's certificate does not name the host of the address, as when the address is an IP address, the `serverName` option gives the name the certificate is verified against, as described under [The address](#the-address).

---

## Configuration

The constructor takes the options of a `ClientOptions` object, and reads the environment, `process.env`, for each setting the options do not give. An option takes precedence over its variable. An option given as `undefined` or `null` is not given; `timeout: null` alone means no limit. `new Client()` reads every setting from the environment.

**Required**

| Variable | Option | Purpose |
|---|---|---|
| `YDFI_SERVER_ADDR` | `serverAddr` | The identity server's address, as described under [The address](#the-address). An empty `serverAddr` is refused, not filled from the variable |
| `YDFI_TLS_CERT_PATH` | `certPath` or `certPem` | The relying party's client certificate chain (PEM) |
| `YDFI_TLS_KEY_PATH` | `keyPath` or `keyPem` | Its private key (PEM) |
| `YDFI_TLS_CA_PATH` | `caPath` or `caPem` | The deployment's CA bundle that verifies the server (PEM) |

`keyPath` is read with `certPath`, and `keyPem` with `certPem`: a key given without its certificate is ignored. A `certPath` given without `keyPath` is refused, once the certificate file is read, with an error that names `keyPath`, and `YDFI_TLS_KEY_PATH` is not read in its place; a `certPem` given without `keyPem` is refused as a key that does not parse. The two certificate variables are used only together: when the options give no certificate, one of them set alone is refused, with an error that names the other. `certPem`, `keyPem` and `caPem` take PEM as a string or as a `Uint8Array`, whose bytes are copied. An empty path, and an empty variable, are the same as none. A file the environment names is not read when the options give that material as PEM.

**Optional**

| Variable | Option | Purpose |
|---|---|---|
| `YDFI_SERVER_NAME` | `serverName` | The name the server's certificate is verified against, as described under [The address](#the-address): a DNS name, an IPv4 address, or an IPv6 address, which may be in brackets. It is checked when the client is built. Required when the address is an IP address. An empty name is the same as none |
| — | `userAgent` | Replaces the default user agent, `ydentifi-typescript/<version>`; the gRPC library adds its own name after it. The empty string selects the default. A character other than visible ASCII and the space is refused |
| — | `keepalive` | HTTP/2 keepalive pings while a call is open, `{ interval, timeout }` in milliseconds, described below |
| — | `timeout` | The timeout of each call that is not a stream, in milliseconds: 30000 unless set. `null` sets no limit, and 0 makes every such call fail at once with a `DeadlineExceededError`, as described under [Deadlines and cancellation](#deadlines-and-cancellation) |
| — | `logger` | The logger of the client's warnings: an object with a `warn` method, such as `console`. The warnings are the refusals of the certificate files, described under [Renewing the certificate](#renewing-the-certificate). Unless set, each is emitted as a process warning |

The two combinations the constructor refuses are a certificate given both as a file and as PEM, `certPath` with `certPem`, and a CA bundle given both as a file and as PEM.

`keepalive` sends a ping every `interval` while a call is open on the connection, whatever its traffic, and closes the connection when no answer comes within `timeout`. An interval that ends while no call is open sends its ping when the next call starts. It keeps open a connection that a NAT or a load balancer may drop while it is idle. The server accepts a ping at most every 5 minutes, and closes a connection that pings more often: an `interval` of 300000 or more keeps it open. An interval below 10000, a negative one included, is raised to 10000, and an absent or zero timeout selects 20000; the client's own `timeout` of 0, by contrast, selects no default. An interval or a timeout above 2147483647, the longest delay of a Node.js timer, is lowered to it. Without `keepalive`, no pings are sent.

```ts
import { Client } from "@ydentifi/client";

// The address and the TLS material come from the environment.
const client = new Client({
  keepalive: { interval: 300_000, timeout: 20_000 },
  timeout: 10_000,
});
```

### The address

The address is a host with an optional port, checked by these rules:

1. An empty address is refused, as is one that holds any of `/ ? # @` or white space. A URL scheme such as `grpc://` is therefore refused.
2. The address has one of three shapes: `[v6]:port`, where `v6` is an IPv6 address (a zone is allowed); `host:port`, with exactly one colon; or a host with no colon. Anything else is refused: more than one colon outside brackets, a stray `[` or `]`, brackets that do not hold an IPv6 address, or an empty host.
3. A port is ASCII decimal digits with a value from 1 to 65535; leading zeros are allowed, and an empty port is refused.
4. A host that is an IP address requires `serverName` or `YDFI_SERVER_NAME`, which is then the verification name. For any other host, the verification name is the server name when one is given, or else the host in lower case.
5. A server name is a DNS name of ASCII letters, digits and hyphens, at most 253 characters, with at most one trailing dot and a last label that is not numeric; an IPv4 address in dotted decimal; or an IPv6 address without a zone, which may be in brackets. Any other server name is refused when the client is built.

The verification name is sent as the HTTP/2 authority of every call, as it is, without a port and with an IPv6 address in brackets, and as the TLS server name without its trailing dots. The server's certificate is matched against it by the client's own check, as described under [The three certificate inputs](#the-three-certificate-inputs).

Host shapes such as `127.1`, `0x7f.1` or `2130706433` are names under these rules, not IP addresses: the server's certificate does not carry them, so TLS verification refuses them at the first call, with an `UnavailableError`. An address never names a local socket: `unix:443` names the host `unix`. The client resolves the address through DNS, unless a proxy is set, as described under [Proxies](#proxies).

The constructor throws a `ConfigurationError` when:

- the options are not an object, or an option is of the wrong type;
- the address, the certificate and key, or the CA bundle are missing;
- the address or the server name breaks the rules above;
- the certificate, or the CA bundle, is given both as a file and as PEM;
- a file cannot be read, or is not a regular file, such as a FIFO or a directory (the error names it by its base name only, never its directory);
- the certificate, key or CA bundle does not parse, including any one certificate of a chain or bundle, or the key is not the certificate's;
- a CA bundle is given but holds no certificate;
- `userAgent`, `keepalive`, `timeout` or `logger` is invalid, as a `logger` without a `warn` method is;
- the Node.js in use cannot offer X25519MLKEM768, as described under [Requirements](#requirements).

The error's message never quotes the content of a file that does not parse: a key that is not PEM is refused with a fixed text. The constructor reads the files at once, synchronously, and keeps the certificate's paths as absolute paths, so that a later change of the working directory reads the same files.

### Proxies

The gRPC library reads an HTTP proxy from the environment, and the client keeps that behavior: `grpc_proxy`, or else `https_proxy`, or else `http_proxy`, names the proxy as an `http://` URL; a value of another scheme is ignored. `no_grpc_proxy`, or else `no_proxy`, lists, separated by commas, the hosts reached without the proxy: a host whose name ends with an entry, or an IPv4 address within an entry written as a CIDR range.

With a proxy set, the client resolves the proxy's address, not the server's, and asks the proxy with HTTP `CONNECT` for a tunnel to the server's host and port, which the proxy resolves. The TLS handshake then runs through the tunnel with the server itself, and verifies it as it does without a proxy. A proxy that cannot be reached, or that refuses the tunnel, ends the call with an `UnavailableError`.

### The three certificate inputs

Mutual TLS authenticates both ends of the connection. Three inputs are involved:

- **The client certificate** (`YDFI_TLS_CERT_PATH`, `certPath`, `certPem`) identifies the relying party to the server. It names the relying party's ID, and the deployment's certificate authority issued it. The server accepts any certificate that authority issued for that ID until it expires, so a renewed certificate works beside the old one, and a leaked key works until its certificate expires.
- **The private key** (`YDFI_TLS_KEY_PATH`, `keyPath`, `keyPem`) proves possession of that certificate. Its file is to be readable by the relying party's process only.
- **The CA bundle** (`YDFI_TLS_CA_PATH`, `caPath`, `caPem`) works the other way: it allows the client to check that it reached the real server. It is required, and the deployment's operator provides it: the server's certificate comes from the deployment's own CA, and neither the system's trust store nor the root certificates bundled with Node.js, which would trust any server a public CA names for the host, are ever used. The verification name is matched against the subject alternative names of the server's certificate by the client's own check, never against its common name: an IP address against the certificate's IP addresses, and any other name against its DNS names, without regard to the case of ASCII letters, where a `*` as the leftmost label of a certificate's name matches any one label. The certificate is also required to name it a Ydentifi server, with exactly one URI of the form `spiffe://<trust domain>/server/<name>`; any other server is refused at the TLS handshake, with an `UnavailableError`.

The client accepts TLS 1.3 only.

### Renewing the certificate

A certificate given by files (`certPath` and `keyPath`, or `YDFI_TLS_CERT_PATH` and `YDFI_TLS_KEY_PATH`) is read by the constructor, and read again before a call, at most once in 60 seconds: the first call made 60 seconds or more after the previous read reads the files, and the calls made while a read is in progress wait for it. A pair that parses, is within its validity period and holds other certificates than the pair in use moves that call and the later ones to a new channel, which presents it; the calls in flight finish on the channel they started on, which is closed once they end. The same certificates, in the same PEM layout or another, are no renewal.

A connection that gRPC opens again on its own, as while calls wait for a server that does not answer, presents the pair in use.

A renewed pair is therefore in use for every call made 60 seconds or more after both files hold it. Calls in flight are not affected by a renewal.

Each file is to be replaced atomically: a new file is written and then renamed over the old one. A pair that cannot be read, does not parse, or is outside its validity period is not presented; the pair in use is presented again, and the refusal is reported once while the same problem lasts, with the files named by their base names only: to the `warn` method of the `logger` option when one is given, and otherwise as a process warning of the type `YdentifiWarning` and the code `YDFI_CERT_FILES_REFUSED`.

```ts
process.on("warning", (warning) => {
  if (warning.name === "YdentifiWarning") {
    console.error(warning.message);
  }
});
```

A certificate given with `certPem` and `keyPem` is used for the client's lifetime; a new client is built to renew it.

### Strings and bytes

A string argument is sent in UTF-8. A JavaScript string that holds a lone surrogate has no UTF-8 encoding, and is refused before anything is sent, with an `InvalidArgumentError` whose `code` is `undefined`. The challenge text and an invite's context are given as text, which is sent in UTF-8, or as bytes, a `Uint8Array` such as a `Buffer`, which are copied and sent as they are; the server judges them. An absent text argument or context is sent empty, and the server judges it as any other.

A number the API carries as a 32-bit unsigned field, such as `count`, `ttlSeconds`, `matchCode` and `radiusMeters`, is a whole number from 0 to 4,294,967,295; any other is refused before anything is sent, in the same way. So is an argument of the wrong type, as from JavaScript code the type checker does not see. The bounds within that range, such as a TTL of 30 to 300 seconds, are the server's to check.

The bytes the client returns, such as a signature or a challenge's context, are a `Uint8Array` of their own, copied from the answer.

---

## Requirements

Node.js 24.5.0 or later is required. The client runs on a server only. It offers the post-quantum key exchange first, and a server that accepts it, as the Ydentifi server does, uses it; a server that does not is answered with X25519, as the Go and Rust clients answer it. A Node.js whose OpenSSL cannot offer X25519MLKEM768 is refused with a `ConfigurationError`, as is a build linked to a system OpenSSL older than 3.5. The official release builds of Node.js 24.5.0 and later bundle OpenSSL 3.5 and offer it, as does a build linked to OpenSSL 3.5 or later.

The package is an ES module, and carries its own type declarations, which refer to the types of Node.js that `@types/node` provides. They type-check with TypeScript 5.0 or later. The package names its entry point and its declarations in the `exports` field of its `package.json` only, with no `main` or `types` field, so a consumer's `moduleResolution` is `node16`, `nodenext` or `bundler`: under `node10`, also named `node`, TypeScript does not find the declarations. With `@types/node` 24, which matches the Node.js this package requires, TypeScript 5.2 or later is required, since those declarations name the `esnext.disposable` library. Under TypeScript 5.0, with `verbatimModuleSyntax` set and `skipLibCheck` not set, the declarations of `@js-sdsl/ordered-map`, a dependency of `@grpc/grpc-js`, fail with TS2748; `skipLibCheck` avoids it.

Every call is asynchronous and runs on the event loop. The constructor alone works synchronously, as it reads the TLS material.

---

## Error handling

A method that is not a stream returns a promise, rejected with a `YdentifiError` on failure; a stream throws the `YdentifiError` from a read. An error is examined in two ways, both on the same error.

**By class**, with `instanceof`:

```ts
import { NotFoundError, type Client } from "@ydentifi/client";

async function exists(client: Client, opaqueId: string): Promise<boolean> {
  try {
    await client.getUser(opaqueId);
    return true;
  } catch (err) {
    if (err instanceof NotFoundError) {
      return false;
    }
    throw err;
  }
}
```

A class covers every reason of its code: on `issueAuthChallenge`, `NotFoundError` also stands for a user with no enrolled phone (`ErrorReason.NO_ACTIVE_DEVICE_FOR_USER`). The reason, read in detail below, tells them apart.

**By detail**, with the reason and the other properties:

```ts
import { AuthStrength, ErrorReason, YdentifiError, type Client } from "@ydentifi/client";

async function ask(client: Client, opaqueId: string): Promise<string | undefined> {
  try {
    const challenge = await client.issueAuthChallenge({
      opaqueId,
      context: "Approve sign-in at ACME",
      minStrength: AuthStrength.DEVICE_ACCESS,
    });
    return challenge.challengeId;
  } catch (err) {
    if (err instanceof YdentifiError && err.reason === ErrorReason.USER_LOCKED) {
      return undefined;
    }
    if (err instanceof YdentifiError) {
      console.error(`${err.name} code=${err.code} reason=${err.reason} trace=${err.traceId} subject=${err.subject}`);
    }
    throw err;
  }
}
```

### Error classes

| Class | gRPC code | Meaning |
|---|---|---|
| `NotFoundError` | 5, `NOT_FOUND` | The user, device or challenge does not exist for the calling relying party. Another relying party's receives the same answer |
| `AlreadyExistsError` | 6, `ALREADY_EXISTS` | What the call would create already exists, as on a repeated request with the same challenge ID |
| `UnauthenticatedError` | 16, `UNAUTHENTICATED` | The certificate passed the TLS handshake, but the server refused it: it names no relying party the server knows, or it expired after the connection opened |
| `PermissionDeniedError` | 7, `PERMISSION_DENIED` | The deployment's operator has disabled the relying party |
| `ResourceExhaustedError` | 8, `RESOURCE_EXHAUSTED` | A per-user limit is spent (reason `RATE_LIMIT_EXCEEDED`), the relying party's user cap is reached (`MAX_USERS_REACHED`), or the relying party holds 1,000 bulk-create keys |
| `ChallengeTooSoonError` | 8, `RESOURCE_EXHAUSTED` | The user's newest challenge is still open and less than 15 seconds old (`CHALLENGE_TOO_SOON`). A `ResourceExhaustedError` |
| `FailedPreconditionError` | 9, `FAILED_PRECONDITION` | The call is valid, but the user or the deployment is not in a state that allows it. `reason` names the state |
| `DeviceLimitReachedError` | 9, `FAILED_PRECONDITION` | The user already has 3 active devices (`MAX_DEVICES_REACHED`). A `FailedPreconditionError` |
| `TOTPLockedError` | 9, `FAILED_PRECONDITION` | The user's TOTP codes are locked after 100 consecutive wrong codes (`TOTP_LOCKED`). A `FailedPreconditionError` |
| `InvalidArgumentError` | 3, `INVALID_ARGUMENT` | A request field failed the server's checks; `field` names it. An argument the client refuses before sending it is of this class too, with no code |
| `UnavailableError` | 14, `UNAVAILABLE` | The server could not be reached, the TLS handshake failed, or the deployment holds more users than its license allows |
| `AbortedError` | 10, `ABORTED` | A concurrent call on the same user, device or key held a lock too long. Nothing changed; the call may be repeated |
| `DeadlineExceededError` | 4, `DEADLINE_EXCEEDED` | The call ran past its timeout or deadline, or its signal timed out |
| `CancelledError` | 1, `CANCELLED` | The call's signal cancelled it, or it was in flight at `close`, or made after it |
| `InternalError` | 13, `INTERNAL` | The server failed, or its answer did not decode |
| `ConfigurationError` | — | The constructor could not build a client, as described under [Configuration](#configuration) |

Every class here extends `YdentifiError`, which extends `Error`. The gRPC code selects the class, and three reasons narrow it: `CHALLENGE_TOO_SOON` under `RESOURCE_EXHAUSTED`, and `MAX_DEVICES_REACHED` and `TOTP_LOCKED` under `FAILED_PRECONDITION`. A code that no class stands for, as a newer server or the transport may give, is a plain `YdentifiError` that carries it.

The gRPC code `UNIMPLEMENTED` is an `UnimplementedError`: a server that does not offer offline approval answers `submitOfflineAnswer` so, as described under [submitOfflineAnswer](#submitofflineanswer).

An offline answer of the wrong form is a `MalformedOfflineAnswerError`, an `InvalidArgumentError` with no code, refused before anything is sent, as described under [submitOfflineAnswer](#submitofflineanswer).

An answer of the server that the client cannot read, such as a time that is not RFC 3339, is a `MalformedResponseError`, which has no code. A server that keeps to its protocol causes it in one case only: a server that does not offer offline approval answers a request of `AnswerMode.OFFLINE` with an online challenge, and `issueAuthChallenge` refuses that answer, as described under [The offline ceremony](#the-offline-ceremony). An answer that does not decode as the API's message, text that is not valid UTF-8 included, ends the call with an `InternalError` instead, as the gRPC library ends it.

### The properties

- `name` is the name of the class, such as `"NotFoundError"`.
- `code` is the gRPC status code, a number, of an answer of the server or of the transport, and of a call the client ends itself as gRPC would: at or after `close`, and on its signal (`CancelledError`, 1), and past its deadline (`DeadlineExceededError`, 4), a call whose deadline had passed before it started included, though it sent no request. It is `undefined` for a local refusal: a `ConfigurationError`, a `MalformedResponseError`, and an argument the client refuses before sending it, such as a TTL of 2^32 seconds or more, or an offline answer of the wrong form.
- `reason` is the server's reason, a name of `ErrorReason`, to be compared with its members, such as `ErrorReason.USER_NOT_FOUND`. It is `"UNSPECIFIED"` when the status carries no detail: a transport error, a status gRPC raised itself, or a local refusal. A reason newer than this SDK is `"UNKNOWN_<n>"`.
- `message` is the status message as received, unchanged, or the description of a local refusal.
- `traceId` is the call's W3C trace ID, 32 hexadecimal characters, when the server attached one. With it, the deployment's operators can find the call in the server's logs.
- `field` is the request field that failed a check, named as the server's API names it, such as `totp_code` for the `code` of `verifyUserTotp`, or `location_constraint.radius_m` for `radiusMeters`.
- `subject` is what the refusal refers to, as the call named it: the opaque ID on a refusal about the user, such as `USER_NOT_FOUND` or `NO_OFFLINE_DEVICE_FOR_USER`; the device ID on `DEVICE_NOT_FOUND`; the challenge ID on `CHALLENGE_NOT_FOUND`, `ANSWER_MODE_MISMATCH` and `CHALLENGE_ALREADY_TERMINAL`. On `RATE_LIMIT_EXCEEDED` from a per-user limit, and on `CHALLENGE_TOO_SOON`, it is `<relying party ID>:<opaque ID>`; on the limit of `unlockUserRequestLimits`, it is `unlock_guard:<relying party ID>:<opaque ID>`. The `USER_LOCKED` of `submitOfflineAnswer` names the opaque ID of the challenge's user, which the call does not send.
- `autoExpiresAt` is set on `RATE_LIMIT_EXCEEDED` from a per-user limit and on `CHALLENGE_TOO_SOON`: the `Date` from which the call is admitted again. A repetition before then is refused.
- `cause`, when set, is the error behind it: the gRPC library's error for an answer, and the signal's reason for a call that its signal ended.

`traceId`, `field`, `subject` and `autoExpiresAt` are `undefined` when the answer does not carry them.

The status details are read only when they carry the call's own code and message. Details that do not, and details that do not decode, are read as none, and the error is then as for a status with no detail.

`String(err)`, which a template literal also gives, is `ydentifi: ` followed by the message, and then ` (trace_id=<trace ID>)` when the error carries a trace ID. The text of an `UnavailableError` with no reason adds, after the message, a note that the TLS handshake may have failed, as described under [Before the first call](#before-the-first-call).

### Errors any call can return

The tables under each call list only that call's own errors. Any call can also be refused with these:

| Class | Reason | When |
|---|---|---|
| `UnavailableError` | — | The server cannot be reached, as when the connection is refused or the name does not resolve, or the TLS handshake refused the certificate: a CA the deployment does not use issued it, or it has expired. The handshake fails before any gRPC status exists, so there is no reason |
| `UnavailableError` | `LICENSE_USER_CAP_REACHED` | The deployment holds over 110% of its licensed seats. Every call is refused until its operator acts |
| `UnavailableError` | `SERVER_UNAVAILABLE` | The server cannot read its own seat counts, so it refuses rather than guess |
| `UnavailableError` | `SERVER_TIMEOUT` | The server's database did not answer in time, as when it is overloaded. The call may be repeated after a backoff |
| `UnauthenticatedError` | `MTLS_CERT_REFUSED` | The certificate passed the handshake but names no relying party the server knows |
| `UnauthenticatedError` | `MTLS_CERT_EXPIRED` | The certificate expired after the connection opened, as described under [Renewing the certificate](#renewing-the-certificate) |
| `PermissionDeniedError` | `PERMISSION_DENIED` | The deployment's operator has disabled the relying party |
| `FailedPreconditionError` | `LICENSE_EXPIRED` | The deployment's license expired more than 30 days ago |
| `FailedPreconditionError` | `LICENSE_VIOLATED` | The server has no license loaded, or refuses the deployment's license for a reason other than its expiry and its licensed seats, such as a policy version this server does not support. Every call is refused until its operator installs a license the server accepts |
| `InvalidArgumentError` | `INVALID_ARGUMENT` | An ID is malformed: an opaque ID that is not 64 lowercase hexadecimal characters, a device ID that is not a UUID (an empty one included), a permanent ID that is over 256 bytes or not printable ASCII, or a challenge ID that is not a ULID. `field` names it. The device ID of `submitOfflineAnswer` is the exception: it is evaluated as part of the answer, as described there |
| `AbortedError` | `SERVER_UNAVAILABLE` | A concurrent call on the same user, device or key held a lock for over 5 seconds. Nothing changed; the call may be repeated |
| `DeadlineExceededError` | — | The call ran past its timeout or deadline, or its signal timed out. The client ended it, or the server reset it at its deadline before the client did, which the gRPC library reports as a cancellation and the client reads as the deadline. A call to an address at which nothing answers ends with this error too, as described under [Deadlines and cancellation](#deadlines-and-cancellation) |
| `DeadlineExceededError` | `SERVER_TIMEOUT` | The call ran past 30 seconds, the server's limit for a call that is not a stream |
| `CancelledError` | — | The client was closed, or the call's signal cancelled it |
| `InternalError` | `SERVER_INTERNAL` | The server failed. The message carries the trace ID: `YDFI_ERROR_SERVER_INTERNAL [<trace ID>]` |
| `InternalError` | `SERVER_INTERNAL` | The server could not read the relying party's record to authenticate the call |

Three refusals come from the client, the request's size or the connection, not from the state of the relying party or the user:

- An argument of the wrong type, a number the API cannot carry, text with no UTF-8 encoding, and call options of the wrong kind are refused with an `InvalidArgumentError` whose `code` is `undefined`, before anything is sent; on a stream, at its first read.
- A request over 64 KiB is refused with a `ResourceExhaustedError` and no reason, as described under [Limits](#limits).
- A server that closes the connection for keepalive pings sent more often than it allows (HTTP/2 `ENHANCE_YOUR_CALM`) ends the call with an `UnavailableError` and no reason, as described under [Known departures](#known-departures). It is not a per-user limit.

The SDK never repeats a call itself. The gRPC library repeats a call in two cases only, in which the server cannot have processed it: a call that never left the client, and, once, a call whose stream the server refused before any processing (HTTP/2 `REFUSED_STREAM`). The repetition keeps the call's deadline. A call that the server may have received is never sent again, and no retry policy is read from name resolution. A call that ends with an `UnavailableError` after its request was sent, as when the connection breaks, may have been processed: its outcome is unknown, and the caller reads the state before it repeats the call. The same holds for a `DeadlineExceededError` or a `CancelledError` of any call whose request was sent: the server may have completed the call before the client stopped waiting, so that a `createUser` repeated after its deadline can create a second user. `updateUserStatus`, `deleteUser`, `revokeDevice`, `banDevice`, `unbanDevice`, `verifyUserTotp`, `issueEnrollmentInvite` and `issueRecoveryInvite` also keep running on the server after the client stops waiting, as described under [Deadlines and cancellation](#deadlines-and-cancellation).

---

## Limits

Each user has limits of their own on the calls that reach their phone or test their codes. A call that finds a limit spent is refused with a `ResourceExhaustedError` with reason `RATE_LIMIT_EXCEEDED`, and `autoExpiresAt` is the time from which it is admitted again.

Each limit holds a number of attempts and earns them back one at a time. The deployment's operator chooses the relying party's plan: Standard unless another is set.

| Call | Standard | Conservative | Permissive |
|---|---|---|---|
| `issueAuthChallenge` | 10, one back every 4 h | 3, one back every 24 h | 20, one back every hour |
| `verifyUserTotp` (wrong codes, and the refusals `USER_LOCKED` and `TOTP_SECRET_KEY_UNAVAILABLE`) | 5, one back every 15 min | 5, one back every 30 min | 10, one back every 5 min |
| `issueEnrollmentInvite` | 5, one back every hour | 3, one back every 4 h | 10, one back every 30 min |
| `issueRecoveryInvite` | 2, one back every 6 h | 2, one back every 24 h | 5, one back every 2 h |
| `issueUserTotpEnrollment` | 10, one back every hour | the same | the same |
| `unlockUserRequestLimits` | 3, one back every 10 min | the same | the same |

- A limit that runs out refuses for at least 30 minutes, or until it has earned an attempt back if that takes longer.
- An approved challenge restores the user's challenge attempts in full, whether approved on the phone's connection or by an offline answer. A denial, a dismissal, a wrong offline answer or an expiry does not.
- `issueAuthChallenge` is refused with a `ChallengeTooSoonError` while the user's newest challenge is still open and less than 15 seconds old. That costs no attempt. An answer or an expiry admits the next challenge at once.
- A request that fails validation (`InvalidArgumentError`) costs no attempt on any call, except a challenge ID already used for a different request, which costs one.
- `unlockUserRequestLimits` restores all of a user's attempts. It has a limit of its own, per user.
- There is no limit on the relying party as a whole.

Other bounds:

| What | Bound |
|---|---|
| Active devices per user | 3 |
| Users per relying party | Set by the deployment's operator (`MAX_USERS_REACHED`) |
| Challenge lifetime (`ttlSeconds`) | 30 to 300 seconds; absent or 0 means 60, or 120 for `AnswerMode.OFFLINE` |
| Invite lifetime (`ttlSeconds`) | 60 to 600 seconds; absent or 0 means 300 |
| Challenge context | 16 to 256 bytes, as described under [issueAuthChallenge](#issueauthchallenge); at most 160 bytes for `AnswerMode.OFFLINE` |
| Invite context | Up to 256 bytes |
| Geofence radius | 50 to 500,000 meters |
| Match code | 0 (off) or 10 to 99 |
| `bulkCreateUsers` count | 1 to 1,000,000 |
| `bulkCreateUsers` idempotency key | 1 to 255 bytes of UTF-8, no NUL; at most 1,000 keys per relying party, each held for 30 days |
| `banDevice` reason | Up to 512 bytes of UTF-8, no NUL |
| Duration of a call that is not a stream | 30 seconds |
| Size of a request | 64 KiB. A larger request is refused with a `ResourceExhaustedError` and no reason, before authentication |

---

## Deadlines and cancellation

Every method that makes a call takes an optional last argument, the call's options, a `CallOptions`:

- `timeout`, in milliseconds: the call ends that long after it starts. `null` sets no limit.
- `deadline`, a `Date`: the call ends at that time. Given alone, it replaces the client's timeout; given with `timeout`, the earlier of the two ends the call.
- `signal`, an `AbortSignal` that cancels the call.

A call that is not a stream ends after the client's `timeout`, 30000 milliseconds unless the constructor's options set another, when its own options set neither a timeout nor a deadline. A client `timeout` of 0 therefore makes every such call fail at once with a `DeadlineExceededError`, without a request; it does not select a default, as a `keepalive` timeout of 0 does. A stream has no timeout unless its own options set one; its timeout is counted from its first read. A deadline more than 99,999,999 hours away is not set.

A call past its deadline is rejected with a `DeadlineExceededError`. A call that its signal cancels is rejected with a `CancelledError`, or with a `DeadlineExceededError` when the signal's reason is a `TimeoutError`, as from `AbortSignal.timeout`. Either way, the server is told that the call ended. A call whose deadline has passed, or whose signal is aborted, before it starts ends at once, without a request, as does a call whose `timeout` is 0. Call options of the wrong kind, such as a negative `timeout`, are refused with an `InvalidArgumentError` whose `code` is `undefined`.

A stream that its deadline, its signal or `close` ends yields the items it received before the end, and its error follows them. A stream the server has ended without an error ends without one, even when a deadline, an abort or `close` comes after that end, while its items are unread.

The end of a call ends the client's wait, but not always the server's work. Once their request is sent, `updateUserStatus`, `deleteUser`, `revokeDevice`, `banDevice`, `unbanDevice`, `verifyUserTotp`, `issueEnrollmentInvite` and `issueRecoveryInvite` keep running on the server after the call's deadline or cancellation, for at most 10 seconds. `submitOfflineAnswer` does the same from the moment the server writes the answer. Their `DeadlineExceededError` or `CancelledError` therefore does not mean that nothing changed: the outcome is unknown, and the caller reads the state before it repeats the call.

```ts
import type { Client, User } from "@ydentifi/client";

async function find(client: Client, opaqueId: string, signal: AbortSignal): Promise<User> {
  // The call ends after 5 seconds, or earlier if the signal is aborted.
  return await client.getUser(opaqueId, { timeout: 5000, signal });
}
```

The server ends a call that is not a stream after 30 seconds. It holds an `awaitChallenge` stream open until the challenge is answered, or until 5 seconds after the challenge expires, when it sends `EXPIRED`. That bound holds only while the connection works: a connection the network drops without a word is not noticed without `keepalive`, and a stream with no timeout then waits for ever. Every stream is therefore given a timeout or a deadline; for a wait, the challenge's lifetime plus a margin, such as 70000 milliseconds for a lifetime of 60 seconds.

```ts
import { isTerminal, type ChallengeStatus, type Client } from "@ydentifi/client";

async function outcome(client: Client, challengeId: string): Promise<ChallengeStatus | undefined> {
  // The challenge lives 120 seconds, and the server ends its wait 5 seconds
  // after it expires; the timeout leaves room for both.
  for await (const frame of client.awaitChallenge(challengeId, { timeout: 130_000 })) {
    if (isTerminal(frame.status)) {
      return frame.status;
    }
  }
  return undefined;
}
```

The client sets no time limit of its own on opening a connection: a call waits for its connection within its own timeout or deadline. A refused connection, or a name that does not resolve, ends the call with an `UnavailableError` at once. An address at which nothing answers, as when a firewall drops the packets, holds the connection attempt open until the operating system abandons it, often after more than a minute, and a call whose timeout ends first, as the default of 30 seconds does, ends with a `DeadlineExceededError`.

`close` ends every call in flight, as described under [close](#close).

---

## Streams

Three methods read a server stream and return an async generator, read with `for await`:

- `exportUsers` yields each [`User`](#user);
- `bulkCreateUsers` yields the opaque ID of each user;
- `awaitChallenge` yields each frame of a challenge's wait, a [`ChallengeResult`](#challengeresult).

```ts
import type { Client } from "@ydentifi/client";

async function exportAll(client: Client): Promise<string[]> {
  // The timeout bounds the whole stream, counted from its first read.
  const ids: string[] = [];
  for await (const user of client.exportUsers(null, { timeout: 600_000 })) {
    ids.push(user.opaqueId);
  }
  return ids;
}
```

- The call starts at the first read. Each call of the method returns a new generator, which is a new call.
- Every failure is thrown from a read, an argument refused before anything is sent included. An error is thrown once, and the stream ends after it.
- The stream ends without an error when the server ends it without one, even when its signal, its timeout or deadline, or `close` comes before its items are read. A generator that has ended is done however often it is read.
- Leaving the loop, by `break`, `return` or a throw, cancels the call, as do the stream's signal, its timeout or deadline, and `close`, also while the stream is held between two reads; the server is told that the call ended. After the signal, the timeout or deadline, or `close`, the stream yields the items it had received, and then throws its error. Messages received but not passed on can be lost at that end, as described under [Known departures](#known-departures).
- A read that waits for the server, as the wait of a challenge does, is ended by the signal, the timeout or the deadline, or by `close`. The generator's own `return()`, called while a read is pending, waits for that read to end before it cancels the call, as every async generator queues its calls.

---

## Concurrency

A `Client` serves every caller of the process: its calls run concurrently on the event loop, over one HTTP/2 connection. One client is built per identity server and shared by every part of the application that calls it. A worker thread builds a client of its own.

`close` closes the client's connections. Calls and streams in flight, calls that wait to start, and calls made after `close` end with a `CancelledError`, except a stream whose whole answer has arrived. A second `close` does nothing, as described under [close](#close).

---

## Secrets

The invite token and the QR payload of an invite, and the three fields of a TOTP enrollment, are secrets: whoever holds the secrets of an invite can enroll a phone for the user, and whoever holds those of a TOTP enrollment can produce the user's codes. Each is read as a property, such as `invite.inviteToken`, and is not an own property of the value: `console.dir`, `console.table` and the spread operator leave it out, and `util.inspect`, and so `console.log`, and `JSON.stringify` write it as `<redacted N bytes>`, with N its length in bytes. The invites and the TOTP enrollment also have a `toString`, which `String`, a template literal and the `%s` of `util.format` use: it writes each secret as `<redacted N bytes>`, and a time in RFC 3339, to the second. A secret is sent on only in the form the application writes itself:

```ts
import type { EnrollmentInvite } from "@ydentifi/client";

function invitePage(invite: EnrollmentInvite): { qrPayload: string; expiresAt: string } {
  return {
    qrPayload: Buffer.from(invite.qrPayload).toString("base64"),
    expiresAt: invite.expiresAt.toISOString(),
  };
}
```

The secrets are read from the value the client returned. A copy of it, such as lodash's `cloneDeep` makes, or a Proxy of it, such as a Vue or MobX store makes, cannot read them: reading a secret through it throws a `TypeError`, and printing it writes each secret as `<redacted>`. A value that holds secrets is therefore not to be cloned or wrapped.

An offline answer is not returned by the client, and is not redacted: it is written to a log, if at all, only as its length.

---

## Security

Scanned on 17 December 2026, against the advisory databases of that day.

| Scan | Tool | Result |
|---|---|---|
| Vulnerabilities in the dependencies | [OSV-Scanner](https://google.github.io/osv-scanner/) v2.6.0 · [OSV.dev](https://osv.dev) | 🟢 No issues found in 34 packages, at the versions the lockfile pins. A consumer's install resolves the newest versions within the package's ranges, which this scan does not cover |
| Licences of the dependencies | [SBOM](https://github.com/ydentifi/typescript/blob/v0.2.1/security/sbom.cdx.json) | 🟢 34 packages: MIT (16), BSD-3-Clause (10), ISC (4), Apache-2.0 (3), (Apache-2.0 AND BSD-3-Clause) (1) |
| Secrets in the published files | [betterleaks](https://github.com/betterleaks/betterleaks) v1.9.0 | 🟢 No leaks found |
| Static analysis | [TypeScript](https://www.typescriptlang.org/) 7.0.2 | 🟢 No type errors |

🟢 Nothing found · 🟡 Found, and does not affect this release: the [VEX](https://github.com/ydentifi/typescript/blob/v0.2.1/security/vex.openvex.json) states why · 🔴 Found, and affects this release

Vulnerabilities are to be reported to [security@ydentifi.io](mailto:security@ydentifi.io); for reference, see our [security policy](https://ydentifi.io/legal/security). [SECURITY.md](https://github.com/ydentifi/typescript/blob/v0.2.1/SECURITY.md) holds the SBOM, the VEX and how to verify this release.

---

## Known departures

The client differs from the Ydentifi clients in other languages in seven points, each a limit of `@grpc/grpc-js`, the gRPC library it is built on, of Node.js, or of the protobuf encoder the client is generated with.

- **An IP address as the TLS server name.** A verification name that is an IP address is sent in the TLS server-name extension, which TLS reserves for host names: grpc-js sends it, and its API has no setting that sends none. The server's certificate is matched against its IP addresses all the same.
- **No ALPN protocol.** The client offers `h2`, and does not refuse a server that selects no ALPN protocol: grpc-js makes no such check, and gives the client no access to the TLS socket.
- **No `AbortError` or `TimeoutError`.** A `CancelledError` is not an `AbortError`, and a `DeadlineExceededError` is not a `TimeoutError`, the errors that the APIs of Node.js give for an aborted signal and a timeout: Node.js exports no class of those errors to extend, an error cannot be both a `DOMException` and a `YdentifiError`, and the `name` of each error is that of its class. A call that its signal ends has the signal's reason as the error's `cause`.
- **Several status-detail headers.** When the trailers of a call hold several `grpc-status-details-bin` headers, Node.js joins their values into one, which is read as one value: the client cannot tell several headers from one.
- **A stream reset for too many pings.** grpc-js does not keep the HTTP/2 error code of a stream reset, so the client tells a reset for keepalive pings sent too often by its text alone: a `RESOURCE_EXHAUSTED` status with no status details and the text `Bandwidth exhausted or memory limit exceeded` is an `UnavailableError`, a server's own status with that text included. Its message is that text.
- **A coordinate of -0.0.** A latitude or longitude of -0.0 is sent as 0: the generated encoder leaves out a coordinate equal to 0, which the server then reads as +0.0.
- **Messages lost at the end of a stream.** A stream takes messages from grpc-js only while fewer than 16 wait unread in it, and grpc-js drops the messages it holds when a deadline or a cancellation ends the call. When a deadline or a cancellation ends a stream with more than 16 unread messages, the messages beyond those 16, which grpc-js had received but not passed on, are therefore lost; the stream yields the items of the 16, and then its error. A message of an export holds up to 500 users. Keeping every message would mean reading without a bound, which would hold a whole export in memory.

---

## API reference

Every method is called on a `Client`. Those that are not streams are `async` and return a promise; the three streams are `async *` methods, which return an async generator at once and start their call at the first read. Each takes an optional last argument, the call's options, described under [Deadlines and cancellation](#deadlines-and-cancellation). A request object is a plain object; its optional fields may be left out, or given as `undefined` or `null`.

IDs:

- An **opaque ID** names a user: 64 lowercase hexadecimal characters. It is the only handle the server keeps for a user, so the relying party stores it with its own user record. It is opaque.
- A **device ID** names one enrollment of one phone: a UUID.
- A **permanent ID** names one user's phone: 32 lowercase hexadecimal characters. It stands in for the ID the authenticator app on the phone reports, which the server never gives out. It is the same for the user's phone under one relying party and one deployment, and differs for another user, another relying party and another deployment; the app installed again may report a new ID, which gives the phone a new permanent ID.
- A **challenge ID** names a challenge: a 26-character ULID.

### Users

#### createUser

Creates an anonymous user for the calling relying party.

```ts signature
async createUser(options?: CallOptions | null): Promise<string>
```

**Returns** the new user's opaque ID.

```ts
import type { Client } from "@ydentifi/client";

async function register(client: Client): Promise<string> {
  // The relying party stores the opaque ID with its own user record.
  return await client.createUser();
}
```

**Errors**

| Class | Reason | When |
|---|---|---|
| `ResourceExhaustedError` | `MAX_USERS_REACHED` | The relying party has as many users as the operator allows. Deleting a user frees a place at once |

**Behavior**

- Every call creates a new user.
- Each server runs at most 4 user creations at once for one relying party: `createUser` calls and the 500-user chunks of `bulkCreateUsers` share them. The others wait, and a call that waits past its deadline is rejected with a `DeadlineExceededError`. Many users are created with `bulkCreateUsers`.

---

#### bulkCreateUsers

Creates many users in one streamed call, for moving an existing user base onto Ydentifi.

```ts signature
async *bulkCreateUsers(
  count: number,
  idempotencyKey: string,
  options?: CallOptions | null,
): AsyncGenerator<string, void, undefined>
```

**Parameters**

- `count` — how many users to create: 1 to 1,000,000.
- `idempotencyKey` — a name for this batch, 1 to 255 bytes. A repeated call with the same key never creates a user twice. The same key always carries the same `count`.

**Returns** a stream of the opaque IDs, as described under [Streams](#streams).

```ts
import type { Client } from "@ydentifi/client";

async function importUsers(client: Client, count: number, key: string): Promise<Set<string>> {
  // A repeated call yields an ID again, so the IDs are kept as a set. The
  // deadline ends the stream; the users created by then stay, and a repeated
  // call with the same key creates the rest.
  const ids = new Set<string>();
  const deadline = new Date(Date.now() + 3_600_000);
  for await (const id of client.bulkCreateUsers(count, key, { deadline })) {
    ids.add(id);
  }
  return ids;
}
```

**Errors**, thrown from a read:

| Class | Reason | When |
|---|---|---|
| `InvalidArgumentError` | `INVALID_ARGUMENT` | `count` is out of range, the key is empty, too long or holds NUL, or the key was used before with another `count`. `field` is `count` when `count` is out of range, and `idempotency_key` otherwise |
| `ResourceExhaustedError` | `RATE_LIMIT_EXCEEDED` | A new key while the relying party already holds 1,000 keys. Each key is held for 30 days from its first user. A key already held is never refused. `field` is `idempotency_key`, and the refusal carries no `autoExpiresAt` |
| `AbortedError` | `SERVER_UNAVAILABLE` | Another call under the same key holds it. The call may be repeated with the same key |

**Behavior**

- Users are created in chunks of 500.
- A repeated call with the same key first yields the IDs the key already created that still exist, including any that an interrupted call created but never delivered. It then creates what is missing. An ID can therefore come from more than one call, and IDs are kept as a set.
- Reaching the relying party's user cap is not an error: the stream ends normally after fewer IDs than `count`. Once the operator raises the cap, a repeated call with the same key creates the rest.

---

#### getUser

Returns one user.

```ts signature
async getUser(opaqueId: string, options?: CallOptions | null): Promise<User>
```

**Returns** the [`User`](#user).

```ts
import { UserStatus, type Client } from "@ydentifi/client";

async function isLocked(client: Client, opaqueId: string): Promise<boolean> {
  const user = await client.getUser(opaqueId);
  return user.status === UserStatus.LOCKED;
}
```

**Errors**

| Class | Reason | When |
|---|---|---|
| `NotFoundError` | `USER_NOT_FOUND` | No user of the relying party has that opaque ID. Another relying party's user receives the same answer. `subject` is the opaque ID sent |

---

#### exportUsers

Streams every user of the relying party, 500 to a page, for exports and for reconciliation with the relying party's own records.

```ts signature
async *exportUsers(startAfterId?: string | null, options?: CallOptions | null): AsyncGenerator<User, void, undefined>
```

**Parameters**

- `startAfterId` — where the export resumes: absent, `null` or empty starts from the beginning, and an opaque ID the export returned continues after it.

**Returns** a stream of the [`User`](#user)s, as described under [Streams](#streams).

```ts
import type { Client } from "@ydentifi/client";

async function lockedUsers(client: Client, startAfterId?: string): Promise<string[]> {
  const ids: string[] = [];
  for await (const user of client.exportUsers(startAfterId, { timeout: 600_000 })) {
    if (user.totpLocked) {
      ids.push(user.opaqueId);
    }
  }
  return ids;
}
```

**Errors**, thrown from a read:

| Class | Reason | When |
|---|---|---|
| `InvalidArgumentError` | `INVALID_ARGUMENT` | `startAfterId` names no user of the relying party, including one deleted since the export returned it. `field` is `start_after_user_id`. The export is resumed from the ID before it, or started again from the beginning |

**Behavior**

- The order of the users is unspecified.
- The server checks the certificate again before every page, so an `UnauthenticatedError` or a `PermissionDeniedError` can arrive in the middle of the stream.

---

#### updateUserStatus

Locks or unlocks a user.

```ts signature
async updateUserStatus(opaqueId: string, status: UserStatus, options?: CallOptions | null): Promise<void>
```

**Parameters**

- `status` — `UserStatus.LOCKED` or `UserStatus.ACTIVE`. A locked user is refused challenges, TOTP checks and invites (`USER_LOCKED`). A string that is not a name of `UserStatus`, or `UNKNOWN_<n>` for a 32-bit `n`, is refused before anything is sent.

```ts
import { UserStatus, type Client } from "@ydentifi/client";

async function lock(client: Client, opaqueId: string): Promise<void> {
  await client.updateUserStatus(opaqueId, UserStatus.LOCKED);
}
```

**Errors**

| Class | Reason | When |
|---|---|---|
| `NotFoundError` | `USER_NOT_FOUND` | No user of the relying party has that opaque ID. `subject` is the opaque ID sent |
| `InvalidArgumentError` | `INVALID_ARGUMENT` | `status` is neither `ACTIVE` nor `LOCKED` |
| `AbortedError` | `SERVER_UNAVAILABLE` | A status change or TOTP enrollment for the same user is in flight. The call may be repeated |

**Behavior**

- Setting the status the user already has succeeds and changes nothing.
- Locking a user ends every open challenge of the user as `EXPIRED` and revokes the user's live invites.

---

#### deleteUser

Deletes a user, with the user's devices and challenges.

```ts signature
async deleteUser(opaqueId: string, options?: CallOptions | null): Promise<void>
```

```ts
import { NotFoundError, type Client } from "@ydentifi/client";

async function remove(client: Client, opaqueId: string): Promise<void> {
  try {
    await client.deleteUser(opaqueId);
  } catch (err) {
    // A user deleted before is deleted all the same.
    if (!(err instanceof NotFoundError)) {
      throw err;
    }
  }
}
```

**Errors**

| Class | Reason | When |
|---|---|---|
| `NotFoundError` | `USER_NOT_FOUND` | No user of the relying party has that opaque ID. `subject` is the opaque ID sent |

**Behavior**

- The user's bans remain, and stay the user's: another user may enroll the phone. `unbanDevice` with the deleted user's opaque ID and `{ permanentId }` lifts one later.
- An open `awaitChallenge` on one of the user's challenges ends with `EXPIRED` at the challenge's expiry, up to 5 seconds after it: the deletion itself does not end the wait.
- An opaque ID is never reused.

---

#### unlockUserRequestLimits

Restores all of a user's attempts on every [per-user limit](#limits).

```ts signature
async unlockUserRequestLimits(opaqueId: string, options?: CallOptions | null): Promise<void>
```

```ts
import type { Client } from "@ydentifi/client";

async function completeRecovery(client: Client, opaqueId: string): Promise<void> {
  // The new phone is enrolled; the attempts the lost phone spent are restored.
  await client.unlockUserRequestLimits(opaqueId);
}
```

**Errors**

| Class | Reason | When |
|---|---|---|
| `NotFoundError` | `USER_NOT_FOUND` | No user of the relying party has that opaque ID. `subject` is the opaque ID sent |
| `ResourceExhaustedError` | `RATE_LIMIT_EXCEEDED` | This user's unlocks are spent: 3, then one back every 10 minutes, on every plan |

**Behavior**

- It is intended for the end of a completed recovery. A lost phone may have spent the user's challenge attempts on sign-ins it could not answer, and enrolling the new phone does not restore them.
- Before a recovery, it would also lift the limit on unanswered challenges, which is what stops a flood of approval requests.
- It does not unlock TOTP codes locked after 100 wrong codes (`TOTPLockedError`). Only a new secret does.

---

### Devices

A user may have 3 active devices. No call returns a device's history; the deployment's server logs hold it.

#### listDevicesForUser

Lists a user's devices.

```ts signature
async listDevicesForUser(opaqueId: string, options?: CallOptions | null): Promise<Device[]>
```

**Returns** the user's [`Device`](#device)s, in every status: active, inactive and banned. It is empty for a user with no device.

```ts
import { DeviceStatus, type Client, type Device } from "@ydentifi/client";

async function activeDevices(client: Client, opaqueId: string): Promise<Device[]> {
  const devices = await client.listDevicesForUser(opaqueId);
  return devices.filter((device) => device.status === DeviceStatus.ACTIVE);
}
```

**Errors**

| Class | Reason | When |
|---|---|---|
| `NotFoundError` | `USER_NOT_FOUND` | No user of the relying party has that opaque ID. `subject` is the opaque ID sent |

**Behavior**

- Each device carries the permanent ID of its phone for the user. It differs for every user, relying party and deployment, so relying parties that compare their lists cannot link one handset's users by it, and one phone enrolled for 2 users has 2 permanent IDs.

---

#### revokeDevice

Revokes one device. It can no longer sign in or approve, and the user's open challenges end if the device was active.

```ts signature
async revokeDevice(opaqueId: string, deviceId: string, options?: CallOptions | null): Promise<void>
```

```ts
import type { Client } from "@ydentifi/client";

async function removeDevice(client: Client, opaqueId: string, deviceId: string): Promise<void> {
  await client.revokeDevice(opaqueId, deviceId);
  // The device's copy of the TOTP secret keeps producing valid codes until
  // a new secret replaces it.
  await client.issueUserTotpEnrollment(opaqueId, false);
}
```

**Errors**

| Class | Reason | When |
|---|---|---|
| `NotFoundError` | `DEVICE_NOT_FOUND` | The user has no device with that ID under the relying party. An unknown opaque ID, another user's device and another relying party's all receive the same answer. `subject` is the device ID sent |

**Behavior**

- The device moves to `DeviceStatus.INACTIVE`. It is used again only after the user enrolls it again.
- Revoking a device that is not active succeeds and changes nothing.
- The user's TOTP secret is not replaced: the device's copy keeps producing valid codes. `issueUserTotpEnrollment` with `reuseExisting` false, called **after** the revocation, takes it away. A new secret goes to every device the user still has.

---

#### banDevice

Bans a phone for one user of the relying party: the user cannot enroll it again.

```ts signature
async banDevice(opaqueId: string, deviceId: string, reason: string, options?: CallOptions | null): Promise<number>
```

**Parameters**

- `deviceId` — one of the user's devices. The ban falls on its phone, for this user.
- `reason` — the relying party's note on the ban, up to 512 bytes, such as `"reported stolen"`.

**Returns** how many of the user's active devices on that phone the ban moved to `DeviceStatus.BANNED`: 0 or 1, since a phone is active at most once for one user. A negative count, which a server that keeps to its protocol never sends, is returned as received.

```ts
import type { Client } from "@ydentifi/client";

async function banStolen(client: Client, opaqueId: string, deviceId: string): Promise<number> {
  return await client.banDevice(opaqueId, deviceId, "reported stolen");
}
```

**Errors**

| Class | Reason | When |
|---|---|---|
| `NotFoundError` | `DEVICE_NOT_FOUND` | As for `revokeDevice` |
| `InvalidArgumentError` | `INVALID_ARGUMENT` | `reason` is over 512 bytes or holds NUL |

**Behavior**

- The ban is on the phone's permanent ID for the user, not on one enrollment.
- Banning a phone that is already banned succeeds and changes nothing.
- When the ban moves the user's active device, the user's challenges still waiting for an answer end `EXPIRED` and the call returns 1. A device that is no longer active keeps its status, its phone is banned for the user all the same, and the call returns 0. No call lists the relying party's bans.
- A ban reaches no other user: another user's device on the same phone keeps its status, and another user may enroll the phone.
- A ban applies to the calling relying party only.
- The user's TOTP secret is not replaced, as for `revokeDevice`: it is replaced after the ban, not before.

---

#### unbanDevice

Lifts a user's ban on a phone, named by one of the user's devices or by its permanent ID.

```ts signature
async unbanDevice(opaqueId: string, phone: BannedPhone, options?: CallOptions | null): Promise<void>
```

**Parameters**

- `opaqueId` — the banned user. With `{ permanentId }`, the server checks only its form and does not look the user up, so the opaque ID of a deleted user is accepted. A ban is lifted only under the banned user's opaque ID: under another, the call succeeds and lifts nothing.
- `phone` — `{ deviceId }`, one of the user's devices, whose phone's ban for the user is lifted; or `{ permanentId }`, the phone's permanent ID as `listDevicesForUser` returned it for the user: up to 256 bytes of printable ASCII. After `deleteUser`, which deletes the user's devices and keeps their bans, the permanent ID is the only way to name the phone.

`phone` gives `deviceId`, `permanentId`, both or neither, and each is sent as given; one that is absent, `null` or empty is sent unset. The server refuses both and neither with an `InvalidArgumentError`.

```ts
import type { Client } from "@ydentifi/client";

async function unban(client: Client, opaqueId: string, permanentId: string): Promise<void> {
  await client.unbanDevice(opaqueId, { permanentId });
}
```

**Errors**

| Class | Reason | When |
|---|---|---|
| `NotFoundError` | `DEVICE_NOT_FOUND` | With `{ deviceId }`: as for `revokeDevice` |

**Behavior**

- The user's banned devices on that phone move to `DeviceStatus.INACTIVE`, not to active: the user enrolls the phone again.
- Lifting a ban that does not exist succeeds and changes nothing.

---

### Challenges

A challenge asks the user to approve something on their phone. It is issued with `issueAuthChallenge`, and its answer is read with `awaitChallenge`. A challenge of the offline ceremony, in which the phone needs no network connection, is answered at the relying party's terminal and submitted with `submitOfflineAnswer`.

#### issueAuthChallenge

Issues a challenge to the user: to the user's phones in the online ceremony, or as request symbols for the relying party's terminal in the offline ceremony.

```ts signature
async issueAuthChallenge(request: IssueAuthChallengeRequest, options?: CallOptions | null): Promise<Challenge>
```

**Parameters**, in an [`IssueAuthChallengeRequest`](#issueauthchallengerequest):

- `opaqueId` — the user.
- `context` — **required.** What the user approves, as text the phone shows, sent in UTF-8, or as its bytes: 16 to 256 bytes, such as `"Transfer of 1,000 EUR to ACME Corp"`, and at most 160 bytes for `AnswerMode.OFFLINE`. The user's signature covers it. [The challenge text](#the-challenge-text) lists what is refused.
- `minStrength` — **required.** The weakest unlock the approval may use: `AuthStrength.DEVICE_ACCESS` (biometric or passcode) or `AuthStrength.BIOMETRIC` (biometric only). An approval always meets it; a decline is not held to it.
- `ttlSeconds` — how long the challenge stays open: 30 to 300 seconds. Absent or 0, the challenge stays open 60 seconds, or 120 for `AnswerMode.OFFLINE`. A value that is not a whole number from 0 to 4,294,967,295 is refused before any request is sent, with an `InvalidArgumentError` whose `code` is `undefined`.
- `matchCode` — optional number matching. The relying party shows this number, 10 to 99, on its own screen; the user types it on the phone before approving. Absent or 0, there is none.
- `locationConstraint` — an optional geofence, described under [LocationConstraint](#locationconstraint).
- `challengeId` — optional: a 26-character uppercase ULID that the relying party creates, so that a request whose response was lost can be repeated without creating a second challenge. Absent or empty, the server creates the ID, and a repeated request creates a second challenge.
- `answerMode` — how the user answers. Absent, `AnswerMode.UNSPECIFIED`, the online ceremony. `AnswerMode.OFFLINE` is the offline ceremony, described under [The offline ceremony](#the-offline-ceremony).

**Returns** a [`Challenge`](#challenge). In the online ceremony, the user's enrolled phones receive the challenge. In the offline ceremony, `offlineTargets` holds a request symbol for each phone of the user that can answer offline.

```ts
import { AuthStrength, type Challenge, type Client } from "@ydentifi/client";

async function askTransfer(client: Client, opaqueId: string): Promise<Challenge> {
  return await client.issueAuthChallenge({
    opaqueId,
    context: "Transfer of 1,000 EUR to ACME Corp",
    minStrength: AuthStrength.BIOMETRIC,
    ttlSeconds: 120,
    matchCode: 42,
  });
}
```

**Errors**

| Class | Reason | When |
|---|---|---|
| `NotFoundError` | `USER_NOT_FOUND` | No user of the relying party has that opaque ID. `subject` is the opaque ID sent |
| `NotFoundError` | `NO_ACTIVE_DEVICE_FOR_USER` | The user has no active device |
| `FailedPreconditionError` | `USER_LOCKED` | The user is locked |
| `FailedPreconditionError` | `NO_OFFLINE_DEVICE_FOR_USER` | The answer mode is `AnswerMode.OFFLINE`, and none of the user's active devices can answer offline. `subject` is the opaque ID sent. No attempt was spent; the user is asked by the online ceremony or by TOTP instead |
| `FailedPreconditionError` | `DEVICE_INCAPABLE` | None of the user's active devices can meet `minStrength`, according to the capabilities each reported within the last 24 hours. A device that reported only `biometric` is also refused for `AuthStrength.DEVICE_ACCESS`; a device whose report is older than 24 hours is never refused |
| `InvalidArgumentError` | `MIN_STRENGTH_REQUIRED` | `minStrength` is `AuthStrength.UNSPECIFIED`. `field` is `min_strength` |
| `InvalidArgumentError` | `INVALID_ARGUMENT` | A field is out of bounds or malformed: `context` (described below), the TTL, the match code, the geofence, an answer mode the server does not define, or a challenge ID that is not an uppercase ULID. For `AnswerMode.OFFLINE`, also a geofence, a match code other than 0, or a `context` over 160 bytes. Or the challenge ID was already used for a different request. `field` names it |
| `AlreadyExistsError` | `CHALLENGE_ALREADY_EXISTS` | The challenge ID was already used for this same request: the repetition found the challenge already issued |
| `ChallengeTooSoonError` | `CHALLENGE_TOO_SOON` | The user's newest challenge is still open and less than 15 seconds old. No attempt was spent. The call is admitted again at `autoExpiresAt`, or once the user answers |
| `ResourceExhaustedError` | `RATE_LIMIT_EXCEEDED` | The user's challenge attempts are spent, as listed under [Limits](#limits) |

Each challenge issued costs one of the user's attempts. So do these refusals: `USER_LOCKED`, `DEVICE_INCAPABLE`, and a reused challenge ID (`CHALLENGE_ALREADY_EXISTS`, or `INVALID_ARGUMENT` for a different request). An unknown user, a user with no active device, a user with no device that can answer offline (`NO_OFFLINE_DEVICE_FOR_USER`), `CHALLENGE_TOO_SOON` and a request that fails validation cost none.

`minStrength` is checked to be given before anything is sent: a request without it is refused with an `InvalidArgumentError` whose `code` is `undefined`. A request without `context` is sent with an empty context, which the server refuses with an `InvalidArgumentError`.

**Behavior**

- A reused challenge ID is compared with the challenge it names on the user, `context`, `minStrength`, the match code, the geofence and the answer mode, not on the TTL.
- A phone enrolled after the challenge was issued cannot answer it.
- An approval with an unlock weaker than `minStrength` is refused to the phone and does not end the challenge, which stays open until another answer or its expiry.
- An approval that fails both the match code and the geofence ends `REJECTED` with `VerificationFailure.WRONG_MATCH_CODE`.

**Accessibility.** `AuthStrength.BIOMETRIC` accepts a biometric only, with no passcode. Some people cannot use one, for medical or physical reasons, or for a while after an injury. For those users a flag on the relying party's own user record selects `AuthStrength.DEVICE_ACCESS`, which accepts the passcode. Ydentifi never sees the flag. The passcode is accepted in the online ceremony only: a challenge of the offline ceremony is always answered after a biometric check, whatever `minStrength` asks.

##### The offline ceremony

In the offline ceremony the phone needs no network connection. The relying party's terminal shows a request symbol, the user's phone scans it, and the answer returns to the terminal as a code of 8 digits that the user types, or as an answer symbol that the terminal's reader reads. The relying party submits it with [`submitOfflineAnswer`](#submitofflineanswer).

- The terminal needs a display that can show one QR code, and a keypad, a QR reader, or both.
- The targets are the user's active devices that hold an offline key, at most 3, in enrollment order. A phone holds one where its application made one at enrollment.
- With two or more targets, the terminal lets the user choose the phone, labelled by `name` and `model`, and, where two look alike, by the first four characters of `deviceId`, which the phone also shows. With one target, its symbol is shown at once. `name` and `model` are not checked by the server: the terminal shows them as untrusted text, escaped for the page or screen that shows them.
- `qrEncoded` is drawn unchanged, as one QR code in alphanumeric mode. The terminal keeps the `deviceId` of the symbol it shows: that device is named when the answer is submitted.
- `context` is at most 160 bytes, besides the rules of [The challenge text](#the-challenge-text), and is refused where the phone would not show it as its bytes: the flags of England, Scotland and Wales, whose tag characters the phone's display drops, and U+180E in a Mongolian word, which an online challenge may carry. A geofence, and a match code other than 0, are refused.
- The phone answers only after a biometric check, with no passcode, whatever `minStrength` asks: `AuthStrength.DEVICE_ACCESS` admits the passcode in the online ceremony only.
- Without a TTL, the challenge stays open 120 seconds.
- The challenge is not sent to the phone over its connection. `awaitChallenge` reports its outcome as for any challenge, and `listActiveChallenges` lists it while it is open.
- A repetition under the same challenge ID is refused with an `AlreadyExistsError` and no symbols: the symbols of a challenge are made once.

```ts
import { AnswerMode, AuthStrength, type Client, type OfflineTarget } from "@ydentifi/client";

async function offlineTargets(client: Client, opaqueId: string): Promise<{ challengeId: string; targets: readonly OfflineTarget[] }> {
  const challenge = await client.issueAuthChallenge({
    opaqueId,
    context: "Withdrawal of 200 EUR at terminal 4",
    minStrength: AuthStrength.BIOMETRIC,
    answerMode: AnswerMode.OFFLINE,
  });
  // The terminal's session keeps the challenge ID, and the device ID of the
  // symbol it shows.
  return { challengeId: challenge.challengeId, targets: challenge.offlineTargets };
}
```

**The terminal's session.** Each challenge is bound to the terminal session that issued it. The relying party keeps the challenge ID, and the device ID of the symbol shown, with that session on its own server, and submits an answer for that session only. The challenge ID is printed in the request symbol and is not a secret: an endpoint that takes a challenge ID and an answer from a browser without that binding lets anyone end another user's challenge, or guess at its code. When the session ends or is abandoned, no further answer is taken for its challenge, which then expires.

A server that does not offer offline approval issues an online challenge for a request of `AnswerMode.OFFLINE`, and its answer names the online mode. `issueAuthChallenge` refuses that answer with a `MalformedResponseError`, which has no code. The online challenge that server issued runs to its expiry. An answer of `AnswerMode.OFFLINE` with no target, or with a target whose `qrEncoded` is not `YOC:` followed by Base45 characters, is refused in the same way: the terminal has no symbol it may draw.

##### The challenge text

`context` is shown to the user, and the user's signature commits to its bytes. The server therefore refuses text a phone might show as something other than its bytes. It holds at most 256 bytes, every byte counted, and at least 16 bytes besides white space and characters that draw a blank, and at least one letter, digit or emoji. Judged against Unicode 17.0, it is refused if it holds:

- bytes that are not UTF-8, or text not in Unicode NFC;
- a control character, tabs and line breaks included, or U+2028 or U+2029;
- white space at either end or two in a row, or any space but U+0020, U+00A0, U+202F and U+3000;
- a private-use, noncharacter or unassigned code point, or U+FFFC;
- a bidirectional formatting character: the embeddings, overrides and isolates, and the marks U+200E, U+200F and U+061C;
- a zero-width joiner or non-joiner outside an emoji sequence Unicode recommends or the words of a script it shapes;
- a variation selector outside a sequence that selects a glyph, or any ideographic variation selector (U+E0100–U+E01EF);
- a tag character outside the flags of England, Scotland and Wales, or a regional indicator outside a recommended flag;
- any other invisible or formatting character, among them the Arabic number signs and the other prepended concatenation marks before a number (U+0600–U+0605, U+06DD, U+070F, U+0890, U+0891, U+08E2, U+110BD and U+110CD), whose sign over the number a phone's display drops;
- a character that draws a blank though it is not a space (U+2800, U+303F, U+1D159, U+13441, U+13442, U+1DA7F, U+1DA80, U+16FE4);
- a combining mark with nothing to mark, or more than six on one character;
- an overlay or enclosing mark (canonical combining class 1, such as the strokes U+0334–U+0338, and general category Me, such as U+20DD–U+20E0), which can strike out an amount the signature still commits to. U+20E3 at the end of a keycap emoji Unicode recommends is allowed.

The refusal names the character and its byte offset.

Real text uses some of what is refused. The relying party normalizes or strips it before it issues the challenge, as neither the client nor the server changes the text (`text.normalize("NFC")` handles the normalization):

- an emoji selector after an emoji that already shows as one (a star or check mark followed by U+FE0F), and a keycap without its U+FE0F;
- soft hyphens, and the zero-width space Thai, Khmer and Shan put between words;
- the Arabic number signs and the end of ayah before a number;
- a zero-width non-joiner where it breaks no join (Persian after alef, Sorani at a word's end);
- right-to-left marks and isolates around numbers and names;
- ideographic variation selectors in Japanese names;
- the Bassa Vah tone marks, some Vedic accents and the Church Slavonic number signs;
- tabs, line breaks, and doubled, leading or trailing spaces, and other space characters;
- the blank Braille pattern between Braille words, which is replaced by a space;
- text not in NFC: decomposed letters, marks in another order (such as Arabic shadda before its vowel, or pointed Hebrew), and Devanagari, Bengali, Gurmukhi and Oriya letters in their precomposed nukta forms.

The check is partial. It lets through:

- a space or a no-break space in each gap between words (about one bit a gap);
- a joiner after a virama in scripts whose fonts draw the same either way, such as Tamil and Sinhala (about 51 bits in 256 bytes);
- standardized variation selectors on CJK ideographs (about 42 bits), and the selector that gives a Myanmar letter its dotted form (about one bit a letter);
- up to six marks on each letter;
- emoji sequences newer than a phone's fonts, which it shows as their parts;
- look-alike letters from other scripts.

The phones draw the text from left to right in the order sent, whatever its letters, so a name in Hebrew or Arabic letters, or a single right-to-left sign in a name, cannot move the amounts and account numbers around it. Whole sentences in Hebrew or Arabic are not supported: their words and numbers follow each other from left to right, the wrong order for their reader.

---

#### awaitChallenge

Streams the frames of a challenge's wait, up to its outcome.

```ts signature
async *awaitChallenge(challengeId: string, options?: CallOptions | null): AsyncGenerator<ChallengeResult, void, undefined>
```

**Returns** a stream of [`ChallengeResult`](#challengeresult) frames, as described under [Streams](#streams). The first frame is the challenge's current state: `PENDING`, `DELIVERED`, or already its outcome. The server ends the stream after the first frame whose status ends the wait, as `isTerminal(status)` reports: `APPROVED`, `DENIED`, `REJECTED`, `EXPIRED` or `DISMISSED`, which end the challenge, or `SUPERSEDED`, which ends this wait while the challenge stays open.

```ts
import { ChallengeStatus, isTerminal, type Client } from "@ydentifi/client";

async function approved(client: Client, challengeId: string, expiresAt: Date): Promise<boolean> {
  // The server ends an unanswered wait up to 5 seconds after the challenge's
  // expiry, so the wait lasts until then, with a margin.
  const deadline = new Date(expiresAt.getTime() + 10_000);
  for await (const frame of client.awaitChallenge(challengeId, { deadline })) {
    if (isTerminal(frame.status)) {
      return frame.status === ChallengeStatus.APPROVED;
    }
  }
  return false;
}
```

**Errors**, thrown from a read:

| Class | Reason | When |
|---|---|---|
| `NotFoundError` | `CHALLENGE_NOT_FOUND` | The relying party has no challenge with that ID. `subject` is the ID sent |
| `InvalidArgumentError` | `INVALID_ARGUMENT` | `challengeId` is not a ULID. `field` is `challenge_id` |

**Behavior**

- A `ChallengeResult` names neither its challenge nor its user, and a wait on an approved challenge answers `APPROVED` again. The challenge ID is therefore kept on the relying party's server, bound to the user and the session that issued the challenge; it is never taken from the browser, and one `APPROVED` is accepted per challenge.
- The wait may begin before or after the user answers. An answer given before the stream opened arrives as its first frame.
- After the first frame, the stream reports only the outcome: a delivery to the phone after the stream opened is not streamed.
- When no answer comes, the server ends the stream with `EXPIRED` up to 5 seconds after the challenge expires. A timeout on the wait is required, as described under [Deadlines and cancellation](#deadlines-and-cancellation).
- A second wait on the same challenge, served by the same server, ends the first with `SUPERSEDED`.
- If the user is deleted during the wait, the wait ends with `EXPIRED` at the challenge's expiry, up to 5 seconds after it.
- A challenge ID in lower case is answered with `CHALLENGE_NOT_FOUND`, although `issueAuthChallenge` refuses one with `INVALID_ARGUMENT`.
- `signature` is the phone's signature over the challenge. The server checked it before it declared `APPROVED`. No call returns the phone's key, so it cannot be checked independently; it is kept as a record. For a challenge of the offline ceremony it is the 64-byte ECDSA P-256 signature, `r` then `s`, of an answer symbol, and it is empty for an approval by code and on `REJECTED`.

---

#### listActiveChallenges

Lists a user's open challenges: those pending or delivered, not yet ended.

```ts signature
async listActiveChallenges(opaqueId: string, options?: CallOptions | null): Promise<ActiveChallenge[]>
```

**Returns** the user's [`ActiveChallenge`](#activechallenge)s, possibly none.

```ts
import type { Client } from "@ydentifi/client";

async function openChallenges(client: Client, opaqueId: string): Promise<string[]> {
  const challenges = await client.listActiveChallenges(opaqueId);
  return challenges.map((challenge) => `${challenge.challengeId} ${challenge.status} until ${challenge.expiresAt.toISOString()}`);
}
```

**Errors**

| Class | Reason | When |
|---|---|---|
| `NotFoundError` | `USER_NOT_FOUND` | No user of the relying party has that opaque ID. `subject` is the opaque ID sent |

**Behavior**

- A challenge past its expiry is not listed: the call ends it as `EXPIRED`.

---

#### submitOfflineAnswer

Submits the answer to a challenge of the offline ceremony: the code the user typed, or the text of the answer symbol the terminal read.

```ts signature
async submitOfflineAnswer(
  challengeId: string,
  deviceId: string,
  answer: OfflineAnswer,
  options?: CallOptions | null,
): Promise<ChallengeStatus>
```

**Parameters**

- `challengeId` — the challenge, as `Challenge.challengeId` named it.
- `deviceId` — the device whose request symbol the terminal showed, as `OfflineTarget.deviceId` named it. It is sent as given.
- `answer` — `{ code }`, the code the user typed: 8 ASCII digits, leading zeros kept, without the space the phone shows between its two halves; or `{ answerText }`, the text the terminal's reader returned for the phone's answer symbol: `YOA:` followed by 120 Base45 characters. Carriage returns and line feeds at the text's end, which a reader appends, are removed; nothing else is changed.

**Returns** the challenge's status after the answer is evaluated: `ChallengeStatus.APPROVED`, `DENIED` or `REJECTED`. The decline reason, the verification failure and the strength are read on `awaitChallenge`. Only `APPROVED` authorizes access: `REJECTED` and `DENIED` are returned, not thrown, so the status is always read.

```ts
import { ChallengeStatus, type Client } from "@ydentifi/client";

async function submit(client: Client, challengeId: string, deviceId: string, code: string): Promise<boolean> {
  const status = await client.submitOfflineAnswer(challengeId, deviceId, { code });
  return status === ChallengeStatus.APPROVED;
}
```

The form of the answer is checked before anything is sent. An answer that gives both a code and an answer text, or neither, a code that is not 8 ASCII digits, and an answer text that does not begin `YOA:`, is not 124 bytes, holds a character outside the Base45 alphabet or does not decode to 80 bytes, are refused with a `MalformedOfflineAnswerError`, an `InvalidArgumentError` whose `code` is `undefined`. The challenge is left as it was, and the answer may be entered again. A reader that types under another keyboard layout than the one it assumes changes letters of the prefix, and its text is refused here.

**Errors**

| Class | Reason | When |
|---|---|---|
| `InvalidArgumentError` | `INVALID_ARGUMENT` | `challengeId` is not a ULID. `field` is `challenge_id` |
| `NotFoundError` | `CHALLENGE_NOT_FOUND` | The relying party has no challenge with that ID. `subject` is the ID sent |
| `FailedPreconditionError` | `ANSWER_MODE_MISMATCH` | The challenge was not issued with `AnswerMode.OFFLINE`. `subject` is the ID sent |
| `FailedPreconditionError` | `CHALLENGE_ALREADY_TERMINAL` | The challenge has ended, or is past its expiry, which marks it `EXPIRED`. `subject` is the ID sent. A submission that loses the challenge to another one at the same moment is answered so as well; the outcome is the first frame of `awaitChallenge` |
| `FailedPreconditionError` | `USER_LOCKED` | The user was locked while the call was under way. `subject` is the user's opaque ID. A lock made before the call ends the challenge `EXPIRED` instead, and the call is refused `CHALLENGE_ALREADY_TERMINAL` |

A refusal evaluates nothing and leaves the challenge as it was.

**Behavior**

- A challenge takes one evaluated answer, and that answer ends it. `APPROVED` is the right code, or an answer symbol that carries a verified approval; `DENIED` is an answer symbol that carries a verified decline. Anything else ends it `REJECTED`, with `VerificationFailure.WRONG_OFFLINE_ANSWER`: a wrong code, an answer symbol whose signature does not verify under the named device's key, or a `deviceId` that is not a target of the challenge or is not active.
- No count of wrong answers is kept. A wrong answer costs the challenge, and a further attempt needs a further challenge, which costs one of the user's attempts as any challenge does. The answer to a wrong answer carries its status and nothing more.
- An approval restores the user's challenge attempts in full. A decline, a wrong answer and an expiry do not.
- `deviceId` is read as a UUID in its 36-character form, with its four hyphens, whatever the case of its letters. Any other form, such as a UUID in braces, with a `urn:uuid:` prefix or without hyphens, and an empty `deviceId`, ends the challenge `REJECTED` as a wrong answer.
- On `awaitChallenge`, an approval by code carries no signature; an approval or a decline by answer symbol carries the symbol's 64-byte ECDSA P-256 signature, `r` then `s`; `REJECTED` carries no expression and no signature. `authStrength` is `AuthStrength.BIOMETRIC` on `APPROVED` and `DENIED`. No location is reported.
- After a call that ends without an answer, as at its deadline or on a transport error, the server may have recorded the answer. The challenge's state is read with `awaitChallenge` before the answer is sent again: a challenge that has ended holds the outcome, and an answer sent to it again is refused with `CHALLENGE_ALREADY_TERMINAL`, which does not tell how it ended; a challenge still `PENDING` did not receive it.
- Answers to one challenge are sent one at a time: a further answer is sent only after the call that carried the earlier one has ended and the challenge's state has been read with `awaitChallenge`.
- A server that does not offer offline approval answers with the gRPC code `UNIMPLEMENTED`, which is an `UnimplementedError`.

---

### TOTP

Every user has a TOTP secret from the moment the user is created, and the user's enrolled phones receive it. Codes are 6 digits, a new one every 30 seconds, SHA-1. The secret may also be given to a standard authenticator app.

#### issueUserTotpEnrollment

Returns the user's TOTP secret, or replaces it with a new one.

```ts signature
async issueUserTotpEnrollment(
  opaqueId: string,
  reuseExisting: boolean,
  options?: CallOptions | null,
): Promise<TOTPEnrollment>
```

**Parameters**

- `reuseExisting` — `true` returns the current secret. `false` replaces it with a new one, which also unlocks codes locked after 100 wrong codes. A value that is not a boolean is refused before anything is sent.

**Returns** a [`TOTPEnrollment`](#totpenrollment): the secret in base32, its `otpauth://` URL, and that URL as a 255×255 QR code PNG. The URL's label may be changed, for example to show the user's name in an authenticator app. All three are secrets, as described under [Secrets](#secrets).

```ts
import type { Client } from "@ydentifi/client";

async function authenticatorQrCode(client: Client, opaqueId: string): Promise<string> {
  const enrollment = await client.issueUserTotpEnrollment(opaqueId, true);
  // A data URL for the page that shows the QR code to the user, once.
  return `data:image/png;base64,${enrollment.qrCodePngBase64}`;
}
```

**Errors**

| Class | Reason | When |
|---|---|---|
| `NotFoundError` | `USER_NOT_FOUND` | No user of the relying party has that opaque ID. `subject` is the opaque ID sent |
| `FailedPreconditionError` | `USER_LOCKED` | The user is locked |
| `FailedPreconditionError` | `TOTP_SECRET_KEY_UNAVAILABLE` | `reuseExisting` is `true` and the stored secret cannot be read. A call with `false` issues a new one |
| `ResourceExhaustedError` | `RATE_LIMIT_EXCEEDED` | The user's enrollment attempts are spent: 10, then one back every hour. Every call spends one |
| `AbortedError` | `SERVER_UNAVAILABLE` | A status change or TOTP enrollment for the same user is in flight. The call may be repeated |

**Behavior**

- A new secret goes to every device the user still has.
- A secret is taken away from a phone in this order: the phone is removed (`revokeDevice`, `banDevice` or `issueRecoveryInvite`); this method is called with `reuseExisting` false; the user is then locked, if required. A phone removed after the new secret was issued may already hold it. Until this call, the old secret's codes still work, so the calls follow one another directly. A locked user is refused, which is why the lock comes last.

---

#### verifyUserTotp

Checks a TOTP code the user typed.

```ts signature
async verifyUserTotp(opaqueId: string, code: string, options?: CallOptions | null): Promise<boolean>
```

**Parameters**

- `code` — exactly 6 ASCII digits.

**Returns** `true` when the code is valid. A code is checked against the current 30-second step and the steps on either side, about 90 seconds in all, and is accepted only if its step is later than the step of the last code accepted for the same secret. **A code therefore works once**: a code already accepted, or any code of an earlier or the same step, returns `false` and spends an attempt, as a wrong code does.

```ts
import { TOTPLockedError, type Client } from "@ydentifi/client";

async function checkCode(client: Client, opaqueId: string, code: string): Promise<boolean> {
  try {
    return await client.verifyUserTotp(opaqueId, code);
  } catch (err) {
    if (err instanceof TOTPLockedError) {
      // Only a new secret lifts the lock; the user signs in by a challenge.
      return false;
    }
    throw err;
  }
}
```

**Errors**

| Class | Reason | When |
|---|---|---|
| `NotFoundError` | `USER_NOT_FOUND` | No user of the relying party has that opaque ID. `subject` is the opaque ID sent |
| `InvalidArgumentError` | `INVALID_ARGUMENT` | `code` is not 6 ASCII digits. `field` is `totp_code` |
| `FailedPreconditionError` | `USER_LOCKED` | The user is locked. The refusal spends an attempt |
| `TOTPLockedError` | `TOTP_LOCKED` | The user's codes are locked after 100 consecutive wrong codes |
| `FailedPreconditionError` | `TOTP_SECRET_KEY_UNAVAILABLE` | The stored secret cannot be read; `issueUserTotpEnrollment` issues a new one. The refusal spends an attempt |
| `ResourceExhaustedError` | `RATE_LIMIT_EXCEEDED` | The user's attempts are spent, as listed under [Limits](#limits) |
| `AbortedError` | `SERVER_UNAVAILABLE` | Another `verifyUserTotp` for the same user is in flight. The call may be repeated |

**Behavior**

- A wrong code returns `false` and spends an attempt. A valid code spends none.
- 100 consecutive wrong codes lock the user's codes. The 100th is checked and charged like any other, and is refused with the `TOTPLockedError`. Every code after it is refused so without being checked or charged, a valid one too. A valid code before the 100th starts the count again.
- Only codes lock. The user stays active, and challenges still work. `User.totpLocked` shows the lock. Only `issueUserTotpEnrollment` with `reuseExisting` false lifts it.

---

### Enrollment and recovery

A user has one live invite at a time. Issuing an invite, of either kind, revokes the user's previous one.

#### issueEnrollmentInvite

Issues an invite that the user scans with the Ydentifi app to enroll a phone.

```ts signature
async issueEnrollmentInvite(request: InviteRequest, options?: CallOptions | null): Promise<EnrollmentInvite>
```

**Parameters**, in an [`InviteRequest`](#inviterequest):

- `opaqueId` — the user.
- `ttlSeconds` — how long the invite can be scanned: 60 to 600 seconds. Absent or 0, the invite lasts 300 seconds. A value that is not a whole number from 0 to 4,294,967,295 is refused before any request is sent, with an `InvalidArgumentError` whose `code` is `undefined`.
- `context` — optional, up to 256 bytes, as text sent in UTF-8 or as bytes. The phone does not show it, and the enrollment does not sign it.

**Returns** an [`EnrollmentInvite`](#enrollmentinvite--recoveryinvite). `qrPayload` is shown as a QR code. The token and the payload are secrets, as described under [Secrets](#secrets).

```ts
import { DeviceLimitReachedError, type Client, type EnrollmentInvite } from "@ydentifi/client";

async function invite(client: Client, opaqueId: string): Promise<EnrollmentInvite | undefined> {
  try {
    return await client.issueEnrollmentInvite({ opaqueId, ttlSeconds: 300 });
  } catch (err) {
    if (err instanceof DeviceLimitReachedError) {
      // The user chooses a device to remove; it is revoked, and the invite
      // is issued again.
      return undefined;
    }
    throw err;
  }
}
```

**Errors**

| Class | Reason | When |
|---|---|---|
| `NotFoundError` | `USER_NOT_FOUND` | No user of the relying party has that opaque ID. `subject` is the opaque ID sent |
| `FailedPreconditionError` | `USER_LOCKED` | The user is locked. The refusal spends an attempt |
| `DeviceLimitReachedError` | `MAX_DEVICES_REACHED` | The user already has 3 active devices. No invite was issued, and an attempt was spent. The user's devices are listed, the user (once authenticated) chooses one to remove, it is revoked, and the invite is issued again |
| `InvalidArgumentError` | `INVALID_ARGUMENT` | The TTL or the context is out of bounds |
| `ResourceExhaustedError` | `RATE_LIMIT_EXCEEDED` | The user's invite attempts are spent, as listed under [Limits](#limits) |

**Behavior**

- An invite enrolls one phone, once.
- Once the phone has claimed the invite, it has 2 more minutes to finish enrolling, even past the invite's expiry.

---

#### issueRecoveryInvite

Revokes all of a user's active devices and issues an invite to enroll a new phone, for a user who has lost their phone.

```ts signature
async issueRecoveryInvite(request: InviteRequest, options?: CallOptions | null): Promise<RecoveryInvite>
```

**Parameters**, in an [`InviteRequest`](#inviterequest): the same as for `issueEnrollmentInvite`.

**Returns** a [`RecoveryInvite`](#enrollmentinvite--recoveryinvite): an invite, and `revokedDeviceCount`, how many devices it revoked.

```ts
import type { Client, RecoveryInvite } from "@ydentifi/client";

async function recover(client: Client, opaqueId: string): Promise<RecoveryInvite> {
  // The relying party has verified, out of band, that the person is the user.
  const invite = await client.issueRecoveryInvite({ opaqueId, ttlSeconds: 600 });
  // The lost phone keeps the TOTP secret until a new one replaces it.
  await client.issueUserTotpEnrollment(opaqueId, false);
  return invite;
}
```

**Errors**

| Class | Reason | When |
|---|---|---|
| `NotFoundError` | `USER_NOT_FOUND` | No user of the relying party has that opaque ID. `subject` is the opaque ID sent |
| `FailedPreconditionError` | `USER_LOCKED` | The user is locked. The refusal spends an attempt |
| `InvalidArgumentError` | `INVALID_ARGUMENT` | The TTL or the context is out of bounds |
| `ResourceExhaustedError` | `RATE_LIMIT_EXCEEDED` | The user's recovery attempts are spent, as listed under [Limits](#limits) |

**Behavior**

- **It revokes every active device of the user,** in the same step as it issues the invite, and ends every open challenge of the user as `EXPIRED`. None of the revoked devices can sign in or approve again.
- **The server takes the call as the authority.** The relying party verifies, out of band, that the person is the user before the call.
- The revoked phones keep their copy of the TOTP secret, and the new phone receives the same secret. When a lost phone may be in someone else's hands, `issueUserTotpEnrollment` with `reuseExisting` false follows this call.
- After the recovery completes, `unlockUserRequestLimits` restores the challenge attempts the lost phone spent.

---

### Closing the client

#### close

Closes the client: ends its calls and closes its connections.

```ts signature
close(): void
```

**Returns** nothing, at once: it does not wait for the calls it ends.

```ts
import type { Client } from "@ydentifi/client";

async function shutDown(client: Client, pending: Promise<unknown>[]): Promise<void> {
  client.close();
  // Each call still in flight is rejected with a CancelledError.
  await Promise.allSettled(pending);
}
```

**Errors**: none. `close` throws nothing; the calls it ends are rejected with a `CancelledError`.

**Behavior**

- Calls and streams in flight, and calls that wait to start, end with a `CancelledError`, unless their whole answer has already arrived, and the server is told that each call ended. A stream held between two reads yields the items it had received, and then throws the error; a stream whose whole answer had arrived yields its items and ends without an error.
- A call made after `close` ends at once with a `CancelledError`, without a request; a stream, at its first read.
- It is idempotent: a second `close` does nothing.
- A closed client is never opened again; a new client is built in its place.
- A call that `close` ends may still have changed the server's state, as described under [Deadlines and cancellation](#deadlines-and-cancellation).

---

## Types

The values the calls return are plain objects, whose properties their types declare read-only, except the invites and the TOTP enrollment, which are classes that keep their secrets as described under [Secrets](#secrets). Times are `Date`s, and an optional time the server leaves empty is `undefined`. The two request types are plain objects that the caller writes.

Every enum below is an object of names, such as `AuthStrength`, and a type of the same name. A value is the name itself, such as `"BIOMETRIC"` for `AuthStrength.BIOMETRIC`: the same name the other Ydentifi SDKs print. A value that a newer server sends and this SDK does not know is `"UNKNOWN_<n>"`, with `n` its number on the wire; its type is `UnknownValue`. An enum given to a call is a name of its enum, or `UNKNOWN_<n>` for a 32-bit `n`; any other value is refused before anything is sent. The comments below give each name's number on the wire.

### User

```ts declaration
import type { UserStatus } from "@ydentifi/client";

interface User {
  readonly opaqueId: string;
  readonly status: UserStatus;
  readonly createdAt: Date;
  readonly lastAuthenticatedAt: Date | undefined; // a UTC day, at midnight; undefined until the first
  readonly lastActivityAt: Date | undefined; // a UTC day, at midnight; undefined until the first
  readonly totpLocked: boolean; // codes locked after 100 consecutive wrong codes
}
```

`lastAuthenticatedAt` and `lastActivityAt` hold the day only, not the time.

### UserStatus

```ts declaration
const UserStatus = {
  UNSPECIFIED: "UNSPECIFIED", // 0
  ACTIVE: "ACTIVE", // 1
  LOCKED: "LOCKED", // 2
} as const;
```

### Device

```ts declaration
import type { DevicePlatform, DeviceStatus } from "@ydentifi/client";

interface Device {
  readonly deviceId: string; // one enrollment of one phone
  readonly permanentId: string; // the phone, for this user; names a banned phone to unbanDevice
  readonly platform: DevicePlatform;
  readonly status: DeviceStatus;
  readonly createdAt: Date;
  readonly lastAuthenticatedAt: Date | undefined; // a UTC day, at midnight; undefined until the first
  readonly name: string; // unchecked; shown as untrusted text
  readonly model: string; // what the phone declared it is, such as "iPhone17,4"; unchecked
}
```

### DevicePlatform

```ts declaration
const DevicePlatform = {
  UNSPECIFIED: "UNSPECIFIED", // 0
  IOS: "IOS", // 1
  ANDROID: "ANDROID", // 2
} as const;
```

### DeviceStatus

```ts declaration
const DeviceStatus = {
  UNSPECIFIED: "UNSPECIFIED", // 0
  ACTIVE: "ACTIVE", // 1
  INACTIVE: "INACTIVE", // 3: revoked or replaced
  BANNED: "BANNED", // 4
} as const;
```

### BannedPhone

```ts declaration
interface BannedPhone {
  deviceId?: string | null | undefined; // a device ID of the user
  permanentId?: string | null | undefined; // a phone's permanent ID
}
```

One of the two is given: the server refuses both and neither, as described under [unbanDevice](#unbandevice).

### Challenge

```ts declaration
import type { AnswerMode, OfflineTarget } from "@ydentifi/client";

interface Challenge {
  readonly challengeId: string;
  readonly expiresAt: Date;
  readonly answerMode: AnswerMode;
  readonly offlineTargets: readonly OfflineTarget[]; // empty unless answerMode is OFFLINE
}
```

### AnswerMode

```ts declaration
const AnswerMode = {
  UNSPECIFIED: "UNSPECIFIED", // 0: the online ceremony
  OFFLINE: "OFFLINE", // 1: the offline ceremony
} as const;
```

### OfflineTarget

```ts declaration
import type { DevicePlatform } from "@ydentifi/client";

interface OfflineTarget {
  readonly deviceId: string; // passed to submitOfflineAnswer when this symbol is shown
  readonly name: string; // unchecked; shown as untrusted text
  readonly model: string; // as the device declared it; not verified
  readonly platform: DevicePlatform;
  readonly qrEncoded: string; // "YOC:" and Base45 characters, drawn unchanged as one QR code
}
```

### OfflineAnswer

```ts declaration
type OfflineAnswer =
  | { code: string; answerText?: undefined } // 8 ASCII digits
  | { answerText: string; code?: undefined }; // "YOA:" and 120 Base45 characters
```

### IssueAuthChallengeRequest

```ts
import { AuthStrength, LocationEnforcement, type IssueAuthChallengeRequest } from "@ydentifi/client";

function transfer(opaqueId: string): IssueAuthChallengeRequest {
  return {
    opaqueId,
    context: "Transfer of 1,000 EUR to ACME Corp",
    minStrength: AuthStrength.BIOMETRIC,
    ttlSeconds: 120,
    matchCode: 42,
    locationConstraint: {
      latitude: 48.8566,
      longitude: 2.3522,
      radiusMeters: 1_000,
      enforcement: LocationEnforcement.REQUIRED,
    },
  };
}
```

The example leaves out `challengeId`, and the server creates the ID. A relying party that repeats a request whose response was lost sets `challengeId` to a ULID of its own, new for each challenge and the same in each repetition of its request: an ID already sent with another request is refused with `INVALID_ARGUMENT`.

`opaqueId` and `minStrength` are required. `context` (a string or a `Uint8Array`) is required by the server: left out, `undefined` or `null`, it is sent empty, and the server refuses it. `ttlSeconds`, `matchCode`, `locationConstraint`, `challengeId` and `answerMode` are optional, each left out, `undefined` or `null` unless set; `answerMode` is then `AnswerMode.UNSPECIFIED`.

### ChallengeResult

```ts declaration
import type {
  AuthStrength,
  ChallengeExpression,
  ChallengeStatus,
  DeclineReason,
  LocationResult,
  VerificationFailure,
} from "@ydentifi/client";

interface ChallengeResult {
  readonly status: ChallengeStatus; // what happened
  readonly expression: ChallengeExpression; // what the user answered
  readonly signature: Uint8Array; // the phone's signature, as described under awaitChallenge

  readonly declineReason: DeclineReason; // set only when status is DENIED
  readonly verificationFailure: VerificationFailure; // set only when status is REJECTED

  readonly locationResult: LocationResult | undefined; // set only when the phone reported a location
  readonly emittedAt: Date; // when the server sent the frame

  readonly authStrength: AuthStrength; // the unlock the phone used; meets minStrength only on APPROVED
}
```

### ChallengeStatus

```ts declaration
const ChallengeStatus = {
  UNSPECIFIED: "UNSPECIFIED", // 0
  PENDING: "PENDING", // 1
  DELIVERED: "DELIVERED", // 2
  APPROVED: "APPROVED", // 3: ends the challenge
  DENIED: "DENIED", // 4: ends it: the user refused
  EXPIRED: "EXPIRED", // 5: ends it
  SUPERSEDED: "SUPERSEDED", // 6: ends this wait; the challenge stays open
  DISMISSED: "DISMISSED", // 7: ends it
  REJECTED: "REJECTED", // 8: ends it: a check refused the approval, or the offline answer was wrong
} as const;
```

`isTerminal(status)` reports whether a status ends a wait: each status that ends the challenge, and `SUPERSEDED`.

Only `APPROVED` authorizes access. A status that `submitOfflineAnswer` returns is always read, since `REJECTED` and `DENIED` are returned, not thrown.

### ChallengeExpression / DeclineReason / VerificationFailure

```ts declaration
const ChallengeExpression = {
  UNSPECIFIED: "UNSPECIFIED", // 0
  APPROVED: "APPROVED", // 1
  DECLINED: "DECLINED", // 2
  DISMISSED: "DISMISSED", // 3
} as const;

const DeclineReason = {
  UNSPECIFIED: "UNSPECIFIED", // 0
  NOT_ME: "NOT_ME", // 1
  SECURITY_CONCERN: "SECURITY_CONCERN", // 2
  WRONG_DETAILS: "WRONG_DETAILS", // 3
  CANCELLED: "CANCELLED", // 4
} as const;

const VerificationFailure = {
  UNSPECIFIED: "UNSPECIFIED", // 0
  LOCATION_MISMATCH: "LOCATION_MISMATCH", // 1
  WRONG_MATCH_CODE: "WRONG_MATCH_CODE", // 2
  WRONG_OFFLINE_ANSWER: "WRONG_OFFLINE_ANSWER", // 3
} as const;
```

### Distinguishing a refusal from a failed check

`status` is what happened. `expression` is what the user answered. They usually agree, and differ in one case: the user approves and a check refuses the approval. That arrives as `REJECTED`, with expression `APPROVED`. A wrong answer to a challenge of the offline ceremony arrives as `REJECTED` with `VerificationFailure.WRONG_OFFLINE_ANSWER` and no expression, since the server cannot tell what the user answered.

```ts
import { ChallengeStatus, type ChallengeResult } from "@ydentifi/client";

function record(result: ChallengeResult): string {
  switch (result.status) {
    case ChallengeStatus.APPROVED:
      return "access is granted";
    case ChallengeStatus.DENIED:
      return `declined: ${result.declineReason}`;
    case ChallengeStatus.REJECTED:
      return `refused by a check: ${result.verificationFailure}`;
    default:
      return result.status;
  }
}
```

Only `APPROVED` grants access, so a branch on `status` alone is safe. The other fields give an accurate record.

`REJECTED` with `VerificationFailure.WRONG_MATCH_CODE` calls for action. A user who approves and types a number that was not on the relying party's screen is what an approval driven from another session looks like, which is what number matching exists to detect. Recording it as a decline by the user records the opposite of what happened.

### AuthStrength

```ts declaration
const AuthStrength = {
  UNSPECIFIED: "UNSPECIFIED", // 0: refused as a minStrength
  DEVICE_ACCESS: "DEVICE_ACCESS", // 1: biometric or passcode
  BIOMETRIC: "BIOMETRIC", // 2: biometric only
} as const;
```

### ActiveChallenge

```ts declaration
import type { ChallengeStatus, LocationConstraint } from "@ydentifi/client";

interface ActiveChallenge {
  readonly challengeId: string;
  readonly status: ChallengeStatus; // PENDING or DELIVERED
  readonly context: Uint8Array;
  readonly locationConstraint: LocationConstraint | undefined;
  readonly issuedAt: Date;
  readonly expiresAt: Date;
  readonly deliveredAt: Date | undefined; // undefined until delivered
}
```

### LocationConstraint

```ts declaration
import type { LocationEnforcement } from "@ydentifi/client";

interface LocationConstraint {
  readonly latitude: number; // -90 to 90
  readonly longitude: number; // -180 to 180
  readonly radiusMeters: number; // 50 to 500,000
  readonly enforcement: LocationEnforcement;
}
```

```ts declaration
const LocationEnforcement = {
  UNSPECIFIED: "UNSPECIFIED", // 0: refused
  ADVISORY: "ADVISORY", // 1: reported, not enforced
  REQUIRED: "REQUIRED", // 2: outside it, an approval is REJECTED
} as const;
```

A constraint is a plain object with the four fields. The server refuses `LocationEnforcement.UNSPECIFIED`.

### LocationResult

```ts declaration
import type { LocationAccuracy, LocationBucket } from "@ydentifi/client";

interface LocationResult {
  readonly bucket: LocationBucket;
  readonly accuracy: LocationAccuracy;
}
```

```ts declaration
const LocationBucket = {
  UNSPECIFIED: "UNSPECIFIED", // 0
  WITHIN_RADIUS: "WITHIN_RADIUS", // 1
  NEAR: "NEAR", // 2
  FAR: "FAR", // 3
  UNAVAILABLE: "UNAVAILABLE", // 4
  DENIED_BY_USER: "DENIED_BY_USER", // 5
} as const;

const LocationAccuracy = {
  UNSPECIFIED: "UNSPECIFIED", // 0
  HIGH: "HIGH", // 1
  MEDIUM: "MEDIUM", // 2
  LOW: "LOW", // 3
} as const;
```

The phone checks the constraint itself and reports only a bucket and an accuracy class, with an approval. The result carries no coordinates, and it is `undefined` on a decline, a dismissal, an expiry, and an approval without a reported location.

### InviteRequest

```ts
import type { InviteRequest } from "@ydentifi/client";

function invite(opaqueId: string): InviteRequest {
  return { opaqueId, ttlSeconds: 600, context: "enrollment from the account page" };
}
```

`opaqueId` is required. `ttlSeconds` and `context` (a string or a `Uint8Array`) are optional, each left out, `undefined` or `null` unless set.

### EnrollmentInvite / RecoveryInvite

```ts declaration
declare class EnrollmentInvite {
  get inviteToken(): Uint8Array; // a secret
  get qrPayload(): Uint8Array; // a secret, shown as a QR code
  readonly expiresAt: Date;
  toString(): string; // each secret as <redacted N bytes>
}

declare class RecoveryInvite {
  get inviteToken(): Uint8Array; // a secret
  get qrPayload(): Uint8Array; // a secret, shown as a QR code
  readonly expiresAt: Date;
  readonly revokedDeviceCount: number;
  toString(): string; // each secret as <redacted N bytes>
}
```

`inviteToken` and `qrPayload` are secrets: whoever holds them can enroll a phone for the user. They are read as properties and printed as their length only, as described under [Secrets](#secrets).

### TOTPEnrollment

```ts declaration
declare class TOTPEnrollment {
  get qrCodePngBase64(): string; // the otpauth:// URL as a QR code, a base64 PNG
  get totpUrl(): string; // otpauth://totp/...
  get secretBase32(): string; // the same secret in base32
  toString(): string; // each field as <redacted N bytes>
}
```

All three fields carry the TOTP secret and are not to be logged or stored in plain text. They are read as properties and printed as their length only, as described under [Secrets](#secrets).

### YdentifiError and ErrorReason

```ts declaration
import type { ErrorReason } from "@ydentifi/client";

declare class YdentifiError extends Error {
  readonly code: number | undefined; // the gRPC status code; undefined for a local refusal
  readonly reason: ErrorReason;
  readonly traceId: string | undefined;
  readonly field: string | undefined;
  readonly subject: string | undefined;
  readonly autoExpiresAt: Date | undefined;
  override toString(): string; // "ydentifi: <message>", as described under The properties
}
```

The error classes and their properties are described under [Error handling](#error-handling). `ErrorReason` is an enum, as above, with a name for every reason of the protocol, such as `ErrorReason.USER_NOT_FOUND`.

### CallOptions

```ts declaration
interface CallOptions {
  deadline?: Date | null | undefined;
  timeout?: number | null | undefined; // milliseconds; null sets no limit
  signal?: AbortSignal | null | undefined;
}
```

The options are described under [Deadlines and cancellation](#deadlines-and-cancellation).

### ClientOptions

```ts declaration
interface ClientOptions {
  serverAddr?: string | null | undefined;
  serverName?: string | null | undefined;
  certPath?: string | null | undefined;
  keyPath?: string | null | undefined;
  certPem?: string | Uint8Array | null | undefined;
  keyPem?: string | Uint8Array | null | undefined;
  caPath?: string | null | undefined;
  caPem?: string | Uint8Array | null | undefined;
  userAgent?: string | null | undefined;
  keepalive?: KeepaliveOptions | null | undefined;
  timeout?: number | null | undefined; // milliseconds; null sets no limit
  logger?: Logger | null | undefined;
}

interface KeepaliveOptions {
  interval: number; // milliseconds
  timeout?: number | null | undefined; // milliseconds
}

interface Logger {
  warn(message: string): void; // one warning
}
```

The options are described under [Configuration](#configuration).

---

## Version

```ts
import { VERSION } from "@ydentifi/client";

console.log(VERSION); // "0.2.1"
```

The default user agent is `"ydentifi-typescript/0.2.1"`, which the gRPC library follows with its own name. Versions are 0.x: a minor version may change the API.

---

## Examples

Every method of `Client` has an example under [API reference](#api-reference). The [examples](https://github.com/ydentifi/typescript/tree/main/examples) directory holds complete programs:

- `quick-start.ts` — a user is created and read back;
- `sign-in.ts` — a challenge is issued and its outcome awaited;
- `enroll.ts` — an enrollment invite is issued for the Ydentifi app to scan;
- `bulk-import.ts` — a user base is created in one streamed call, under an idempotency key;
- `totp.ts` — a TOTP code is checked;
- `offline.ts` — a challenge of the offline ceremony is issued, and the code the user typed is submitted.

Each reads its configuration from the environment variables of [Configuration](#configuration). In a clone of the repository, after `npm ci` and `npm run build`, each runs with `node examples/<name>.ts`, as Node.js 24.5 runs TypeScript whose types it can strip.

---

## License

Apache License 2.0. See [LICENSE](LICENSE).
