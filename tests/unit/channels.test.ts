import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { Channels } from "../../src/channels.js";

/** A channel that counts its closes. */
class Channel {
  closes = 0;
  constructor(readonly name: string) {}
  close(): void {
    this.closes += 1;
  }
}

describe("the client's channels", () => {
  test("a replaced channel with no call in flight is closed at once", () => {
    const first = new Channel("first");
    const second = new Channel("second");
    const channels = new Channels(first);
    channels.replace(second);
    assert.equal(channels.current, second);
    assert.equal(first.closes, 1);
    assert.equal(second.closes, 0);
    channels.close();
    assert.equal(first.closes, 1, "the replaced channel is not kept open");
  });

  test("a replaced channel is closed once its last call in flight ends", () => {
    const first = new Channel("first");
    const second = new Channel("second");
    const channels = new Channels(first);
    channels.started(first);
    channels.started(first);
    channels.replace(second);
    assert.equal(first.closes, 0, "its calls are in flight");
    channels.ended(first);
    assert.equal(first.closes, 0, "a call is still in flight");
    channels.ended(first);
    assert.equal(first.closes, 1);
    channels.close();
    assert.equal(first.closes, 1, "the replaced channel is not kept open");
  });

  test("the channel in use is not closed when its calls end", () => {
    const first = new Channel("first");
    const channels = new Channels(first);
    channels.started(first);
    channels.ended(first);
    assert.equal(first.closes, 0);
  });

  test("close closes the channel in use and every replaced one, once each", () => {
    const first = new Channel("first");
    const second = new Channel("second");
    const third = new Channel("third");
    const channels = new Channels(first);
    channels.started(first);
    channels.replace(second);
    channels.started(second);
    channels.replace(third);
    channels.close();
    assert.deepEqual([first.closes, second.closes, third.closes], [1, 1, 1]);
    channels.ended(first);
    channels.ended(second);
    assert.deepEqual([first.closes, second.closes, third.closes], [1, 1, 1]);
  });
});
