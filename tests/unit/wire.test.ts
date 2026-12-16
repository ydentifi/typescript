// The reading of the protobuf bytes of an answer, which needs no server.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { BinaryWriter } from "@bufbuild/protobuf/wire";

import { strictReader } from "../../src/wire.js";

const BOM = [0xef, 0xbb, 0xbf];

/** The text fields of a message whose fields 1 and 2 hold these bytes, as the reader reads them. */
function readTexts(first: number[], second: number[]): string[] {
  const bytes = new BinaryWriter().uint32(10).bytes(Uint8Array.from(first)).uint32(18).bytes(Uint8Array.from(second)).finish();
  const reader = strictReader(bytes);
  const texts: string[] = [];
  while (reader.pos < reader.len) {
    reader.tag();
    texts.push(reader.string());
  }
  return texts;
}

describe("the text of an answer", () => {
  test("a byte order mark that begins a text field is kept as U+FEFF, as the bytes hold it", () => {
    const abc = [0x61, 0x62, 0x63];
    assert.deepEqual(readTexts([...BOM, ...abc], [...BOM]), ["﻿abc", "﻿"]);
    assert.deepEqual(readTexts([...abc, ...BOM], [...BOM, ...BOM]), ["abc﻿", "﻿﻿"]);
  });

  test("a text field that is not UTF-8 is refused", () => {
    assert.throws(() => readTexts([0x61], [0xff]), TypeError);
  });
});
