// The reading of the protobuf bytes of an answer.
//
// No module that the package's declarations import imports this one, so that
// the type check of a program that uses the package never reads the
// declarations of @bufbuild/protobuf, which need TypeScript 5.7 or later.

import { BinaryReader } from "@bufbuild/protobuf/wire";

/** The decoder of protobuf text, which refuses bytes that are not UTF-8. */
const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/**
 * Returns a protobuf reader whose text fields are refused when they are not
 * UTF-8, as protobuf requires, in place of a reading with U+FFFD.
 */
export function strictReader(bytes: Uint8Array): BinaryReader {
  return new BinaryReader(bytes, (utf8) => STRICT_UTF8.decode(utf8));
}
