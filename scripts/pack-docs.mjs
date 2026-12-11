// Copies the README and LICENSE into the package as it is packed (its prepack; postpack removes
// them). npm shows the README on the package's page, away from the repository, so its links to
// the repository's files become links to them on GitHub there.
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const pkg = process.cwd();
const { repository } = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8"));
const github = repository.url.replace(/^git\+/, "").replace(/\.git$/, "");

const readme = readFileSync(join(root, "README.md"), "utf8").replace(
  // A link or image whose target names no scheme (http:, mailto:, …) and isn't a heading's.
  /(!?)\[([^\]]*)\]\((?![a-z][a-z0-9+.-]*:|#)([^)\s]+)\)/gi,
  (_, image, text, target) => {
    const [path] = target.split("#");
    if (!existsSync(join(root, path)))
      throw new Error(`README.md links to ${target}, which isn't in the repository`);
    // HEAD: the default branch, whatever it is named.
    return `${image}[${text}](${github}/${image ? "raw" : "blob"}/HEAD/${target})`;
  },
);
writeFileSync(join(pkg, "README.md"), readme);
copyFileSync(join(root, "LICENSE"), join(pkg, "LICENSE"));
