// The client's channels: the one that calls use, and those that a renewed
// certificate replaced, each closed once no call is in flight on it.
//
// A grpc-js channel that is closed fails the calls that still wait on it for
// a connection, so a replaced channel is closed only when its calls have
// ended.

/** A channel, as this file uses it. */
export interface Closable {
  close(): void;
}

export class Channels<C extends Closable> {
  #current: C;
  /** The calls in flight on each channel that has any. */
  readonly #inFlight = new Map<C, number>();
  /** The replaced channels that still have calls in flight. */
  readonly #replaced = new Set<C>();

  constructor(current: C) {
    this.#current = current;
  }

  /** The channel that calls use. */
  get current(): C {
    return this.#current;
  }

  /** Makes `next` the channel that calls use, and closes the one it replaces once no call is in flight on it. */
  replace(next: C): void {
    const old = this.#current;
    this.#current = next;
    if (this.#inFlight.has(old)) {
      this.#replaced.add(old);
    } else {
      old.close();
    }
  }

  /** Records a call started on a channel. */
  started(channel: C): void {
    this.#inFlight.set(channel, (this.#inFlight.get(channel) ?? 0) + 1);
  }

  /** Records a call ended on a channel, and closes a replaced channel that has no call left. */
  ended(channel: C): void {
    const left = (this.#inFlight.get(channel) ?? 1) - 1;
    if (left > 0) {
      this.#inFlight.set(channel, left);
      return;
    }
    this.#inFlight.delete(channel);
    if (this.#replaced.delete(channel)) {
      channel.close();
    }
  }

  /** Closes every channel. */
  close(): void {
    this.#current.close();
    for (const channel of this.#replaced) {
      channel.close();
    }
    this.#replaced.clear();
  }
}
