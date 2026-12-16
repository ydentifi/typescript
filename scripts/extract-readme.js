// Writes each TypeScript code block of README.md to a file of its own under
// build/readme, for `tsc -p tsconfig.examples.json` to type-check against the
// SDK's sources; no block is run. The fences that README.md may hold:
//
//   ts              a module of its own, named after the README line of its
//                   fence.
//   ts signature    the declaration of a method of Client, which a test
//                   compares with the code; not written.
//   ts declaration  declarations of the SDK's types (interface, type, declare
//                   class, const), each of which is checked against the SDK's
//                   own export of the same name: the file declares the block
//                   inside a namespace and requires, for each name, that the
//                   two types are identical, readonly and optionality
//                   included.
//   bash            not TypeScript; not written.
//
// Any other fence is refused, so that no example goes unchecked. A fence is
// three backticks at the start of a line; an indented fence, a tilde fence
// and a longer fence are refused. A closing fence may carry trailing blanks,
// and the lines of the file may end in CRLF.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const OUT = "build/readme";
const KNOWN = new Set(["ts", "ts signature", "ts declaration", "bash"]);

const lines = readFileSync("README.md", "utf8").split(/\r?\n/);
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

// Two types are identical when each is assignable to the other through a
// generic conditional type, which, unlike assignability, tells apart readonly
// and optional properties. Shape drops what a type keeps private, keeps the
// modifiers of each property, and leaves out toJSON and the inspect hook of
// the secret-holding classes, which the README documents under Secrets and
// does not declare.
const HEADER = `import * as Sdk from "@ydentifi/client";
import { inspect } from "node:util";
type Exact<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Shape<T> = { [K in keyof T as K extends "toJSON" | typeof inspect.custom ? never : K]: T[K] };
type Holds<T extends true> = T;
`;

function declaration(open) {
  const imports = [];
  const body = [];
  let inImport = false;
  for (const line of open.body) {
    if (inImport || line.startsWith("import ")) {
      imports.push(line);
      inImport = !line.endsWith(";");
    } else {
      body.push(line);
    }
  }
  const names = [];
  const declared = /^(interface|type|declare class|const) (\w+)/;
  const text = body
    .map((line) => {
      const found = declared.exec(line);
      if (found === null) {
        return line;
      }
      names.push({ kind: found[1], name: found[2] });
      return `export ${line}`;
    })
    .join("\n");
  if (names.length === 0) {
    throw new Error(`README.md:${open.number}: the block declares no interface, type, class or const`);
  }
  const checks = names.map(({ kind, name }) =>
    kind === "const"
      ? `type Check${name} = Holds<Exact<typeof Readme.${name}, typeof Sdk.${name}>>;`
      : `type Check${name} = Holds<Exact<Shape<Readme.${name}>, Shape<Sdk.${name}>>>;`,
  );
  return `${HEADER}${imports.join("\n")}\nnamespace Readme {\n${text}\n}\n${checks.join("\n")}\n`;
}

let open;
let written = 0;
for (const [index, line] of lines.entries()) {
  const number = index + 1;
  if (open === undefined) {
    if (!/^\s*(`{3}|~{3})/.test(line)) {
      continue;
    }
    const fence = /^```([^`]*)$/.exec(line);
    if (fence === null) {
      throw new Error(`README.md:${number}: the fence is indented, or is not three backticks`);
    }
    const info = fence[1].trim();
    if (!KNOWN.has(info)) {
      throw new Error(`README.md:${number}: the fence "${info}" is none of ${[...KNOWN].join(", ")}`);
    }
    open = { info, number, body: [] };
  } else if (/^\s*(`{3,}|~{3,})/.test(line) && !/^```[ \t]*$/.test(line)) {
    // A line that CommonMark could read as this block's closing fence, or as
    // a fence of its own, but that is not exactly three backticks at the
    // start of the line: refused, so that no block escapes the type-check.
    throw new Error(`README.md:${number}: a fence-like line inside the block opened at line ${open.number}`);
  } else if (/^```[ \t]*$/.test(line)) {
    const name = String(open.number).padStart(4, "0");
    if (open.info === "ts") {
      writeFileSync(`${OUT}/line-${name}.ts`, `${open.body.join("\n")}\n`);
      written++;
    } else if (open.info === "ts declaration") {
      writeFileSync(`${OUT}/declaration-${name}.ts`, declaration(open));
      written++;
    }
    open = undefined;
  } else {
    open.body.push(line);
  }
}
if (open !== undefined) {
  throw new Error(`README.md:${open.number}: the block is not closed`);
}
if (written === 0) {
  throw new Error("README.md holds no block fenced ts");
}
console.log(`${written} TypeScript blocks of README.md written to ${OUT}`);
