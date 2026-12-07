import { readFileSync, writeFileSync } from "node:fs";
import { createGitHubReader, requireMatchingCommitIdentity, verifyProviderPins, verifySourceIdentity } from "./git-oid.mjs";

const [mode, path] = process.argv.slice(2);
if ((mode !== "record" && mode !== "verify") || !path) throw new Error("Usage: check-git-identity.mjs record|verify SOURCE_IDENTITY.json");
const read = createGitHubReader(process.env);
const identity = await verifySourceIdentity(process.env, process.cwd(), read);
if (mode === "record") {
  await verifyProviderPins(read);
  writeFileSync(path, JSON.stringify(identity, null, 2) + "\n", { flag: "wx" });
} else {
  requireMatchingCommitIdentity(JSON.parse(readFileSync(path, "utf8")), identity);
}
console.log(`PASS: ${mode} exact source identity ${identity.repository} ${identity.object_format} ${identity.commit_oid}`);
