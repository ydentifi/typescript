// The certificate given as files, read again before a call, at most once in
// 60 seconds.

import type { SecureContext } from "node:tls";

import { type Logger, baseName, readFileTextAsync } from "./config.js";
import { type Identity, checkDates, parseIdentity, sameChain, secureContext } from "./tls.js";

/** The files of the relying party's certificate and key, and the pair in use. */
export class CertificateFiles {
  readonly #certPath: string;
  readonly #keyPath: string;
  readonly #ca: readonly string[];
  #identity: Identity;
  /** The reason the files were last refused for, so that each problem is reported once while it lasts. */
  #refusal: string | undefined;
  /** The logger of the refusals, or `undefined` for process warnings. */
  readonly #logger: Logger | undefined;

  constructor(
    paths: { readonly certPath: string; readonly keyPath: string },
    identity: Identity,
    ca: readonly string[],
    logger?: Logger,
  ) {
    this.#certPath = paths.certPath;
    this.#keyPath = paths.keyPath;
    this.#identity = identity;
    this.#ca = ca;
    this.#logger = logger;
  }

  /**
   * Reads the files, the certificate file first, then the key file. A pair
   * that parses and is within its validity period is accepted. An accepted
   * pair that holds other certificates than the pair in use becomes the pair
   * in use, and the TLS context of a channel that presents it is returned.
   * Otherwise the pair in use is kept and `undefined` is returned: the same
   * certificates, in the same encoding or another, are no renewal, and a pair
   * that cannot be used, the pair in use included, is reported to the logger,
   * or else as a process warning of the type `YdentifiWarning`, unless its
   * reason is the one reported last. An accepted pair clears that reason. It
   * never rejects.
   */
  async read(): Promise<SecureContext | undefined> {
    let identity: Identity;
    let context: SecureContext | undefined;
    try {
      const certText = await readFileTextAsync(this.#certPath);
      const keyText = await readFileTextAsync(this.#keyPath);
      identity = parseIdentity(certText, keyText);
      checkDates(identity, baseName(this.#certPath));
      if (!sameChain(identity.chain, this.#identity.chain)) {
        context = secureContext(identity, this.#ca);
      }
    } catch (err) {
      this.#refuse(err instanceof Error ? err.message : String(err));
      return undefined;
    }
    this.#refusal = undefined;
    if (context === undefined) {
      return undefined;
    }
    this.#identity = identity;
    return context;
  }

  #refuse(reason: string): void {
    if (reason === this.#refusal) {
      return;
    }
    this.#refusal = reason;
    const message =
      `certificate files ${baseName(this.#certPath)} and ${baseName(this.#keyPath)} not used; ` +
      `the certificate in use is presented again: ${reason}`;
    if (this.#logger === undefined) {
      process.emitWarning(message, { type: "YdentifiWarning", code: "YDFI_CERT_FILES_REFUSED" });
      return;
    }
    try {
      this.#logger.warn(message);
    } catch {
      // A logger that throws does not end the call that read the files, as a
      // logging library drops the failure of its own output.
    }
  }
}
