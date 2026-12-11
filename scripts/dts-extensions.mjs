// tsc rewrites relative ".ts" imports to ".js" in emitted JavaScript, not in declarations: this
// does the same for the .d.ts files under the directory given, so every consumer resolves them.
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const dir = process.argv[2];
for (const name of await readdir(dir, { recursive: true })) {
  if (!name.endsWith(".d.ts")) continue;
  const path = join(dir, name);
  const text = await readFile(path, "utf8");
  await writeFile(path, text.replace(/((?:from\s+|import\()"\.{1,2}\/[^"]+)\.tsx?"/g, '$1.js"'));
}
