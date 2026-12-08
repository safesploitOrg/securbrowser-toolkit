// Git identity is not an artifact checksum or proof of human approval.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { SEVENZIP_VENDOR } from "./sevenzip-vendor-config.mjs";

const API = "https://api.github.com";
export const SOURCE_REPOSITORY = "github.com/safesploitorg/securbrowser-toolkit";
// Independently reviewed upstream contexts; never derive these from the consumer.
export const PROVIDER_FORMATS = Object.freeze({
  "github.com/actions/checkout": "sha1",
  "github.com/actions/setup-node": "sha1",
  "github.com/actions/upload-artifact": "sha1",
  "github.com/actions/download-artifact": "sha1",
  "github.com/github/codeql-action": "sha1",
  "github.com/actions/upload-pages-artifact": "sha1",
  "github.com/actions/configure-pages": "sha1",
  "github.com/actions/deploy-pages": "sha1",
  "github.com/arktronic/sevenzip-wasm": "sha1",
});

export function repositoryIdentity(name) {
  if (typeof name !== "string" || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(name) || name !== name.trim() || name.split("/").some((part) => part === "." || part === "..")) {
    throw new Error("Invalid GitHub repository identity.");
  }
  return `github.com/${name.toLowerCase()}`;
}

function repositoryName(repository) {
  if (typeof repository !== "string" || !repository.startsWith("github.com/") || repositoryIdentity(repository.slice(11)) !== repository) throw new Error("Invalid canonical repository identity.");
  return repository.slice(11);
}

export function isFullGitOid(oid, format) {
  const length = format === "sha1" ? 40 : format === "sha256" ? 64 : 0;
  return length > 0 && typeof oid === "string" && oid.length === length && !/[^0-9a-f]/.test(oid) && /[1-9a-f]/.test(oid);
}

function validateIdentity(identity) {
  repositoryName(identity?.repository);
  if (!isFullGitOid(identity.commit_oid, identity.object_format)) throw new Error("Invalid full Git commit OID for the established object format.");
}

export function requireMatchingCommitIdentity(candidate, expected) {
  validateIdentity(candidate);
  validateIdentity(expected);
  if (candidate.repository !== expected.repository || candidate.object_format !== expected.object_format || candidate.commit_oid !== expected.commit_oid) throw new Error("Git repository, object format or commit identity mismatch.");
}

export function verifyCheckout(directory, expected) {
  validateIdentity(expected);
  // Use the trusted checkout and disable ambient Git object-store overrides.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
  const git = (...args) => execFileSync("git", ["--no-replace-objects", "--no-lazy-fetch", "-C", directory, ...args], { env, encoding: "utf8", timeout: 15_000, stdio: ["ignore", "pipe", "pipe"] }).trim();
  if (realpathSync(git("rev-parse", "--show-toplevel")) !== realpathSync(directory)) throw new Error("Unexpected checkout root.");
  const origin = git("remote", "get-url", "origin").match(/^https:\/\/github\.com\/([^/]+\/[^/]+?)(?:\.git)?$/);
  if (!origin || repositoryIdentity(origin[1]) !== expected.repository) throw new Error("Unexpected checkout repository origin.");
  const format = git("rev-parse", "--show-object-format=storage");
  if (format !== git("rev-parse", "--show-object-format=output")) throw new Error("Unsupported mixed Git object representations.");
  const oid = expected.commit_oid;
  const actual = { repository: expected.repository, object_format: format, commit_oid: git("rev-parse", "--verify", "HEAD") };
  requireMatchingCommitIdentity(actual, expected);
  if (git("rev-parse", "--verify", "--end-of-options", oid) !== oid || git("cat-file", "-t", oid) !== "commit") throw new Error("Expected an existing exact commit object.");
  return actual;
}

export function createGitHubReader(env, request = fetch) {
  if (!env.GH_TOKEN || env.GITHUB_API_URL !== API || env.GITHUB_SERVER_URL !== "https://github.com" || repositoryIdentity(env.GITHUB_REPOSITORY) !== SOURCE_REPOSITORY) throw new Error("Expected a scoped GitHub.com SecurBrowser runner.");
  return async (repository, path) => {
    const base = `${API}/repos/${repositoryName(repository)}`;
    // Only these repository-scoped read endpoints are used for identity checks.
    if (path !== "/hash-algorithm" && !/^\/git\/commits\/[0-9a-f]+$/.test(path)) throw new Error("Unexpected Git identity API path.");
    const response = await request(`${base}${path}`, {
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${env.GH_TOKEN}`, "X-GitHub-Api-Version": "2026-03-10" },
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`Git identity lookup failed: HTTP ${response.status} (${repository}${path}).`);
    return response.json();
  };
}

export async function resolveRemoteCommit(read, repository, oid, expectedFormat) {
  const metadata = await read(repository, "/hash-algorithm");
  const format = metadata?.hash_algorithm;
  if ((expectedFormat !== undefined && format !== expectedFormat) || !isFullGitOid(oid, format)) throw new Error("Unknown or mismatched provider object format or full commit OID.");
  const path = `/git/commits/${oid}`;
  const commit = await read(repository, path);
  const expectedUrl = `${API}/repos/${repositoryName(repository)}${path}`;
  if (commit?.sha !== oid || typeof commit.url !== "string" || commit.url.toLowerCase() !== expectedUrl || !isFullGitOid(commit.tree?.sha, format)) throw new Error("Remote commit identity or origin mismatch.");
  return { repository, object_format: format, commit_oid: oid };
}

export async function verifySourceIdentity(env, directory = process.cwd(), read = createGitHubReader(env)) {
  if (repositoryIdentity(env.GITHUB_REPOSITORY) !== SOURCE_REPOSITORY) throw new Error("Unexpected source repository.");
  const identity = await resolveRemoteCommit(read, SOURCE_REPOSITORY, env.GITHUB_SHA);
  return verifyCheckout(directory, identity);
}

// This repository uses one plain block-style uses reference per line.
// Review YAML structure separately; this is not a general YAML policy parser.
export function workflowPins(source, contexts = PROVIDER_FORMATS) {
  const pins = [];
  for (const line of source.split("\n")) {
    const match = line.match(/^[ \t]*(?:#[ \t]*)?(?:-[ \t]*)?uses:[ \t]*(.*)$/);
    if (!match) continue;
    const reference = match[1].split(/[ \t]+#/)[0].trim();
    if (reference === "./.github/workflows/deploy-pages.yml") continue;
    const parts = reference.match(/^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)(?:\/[A-Za-z0-9_./-]+)?@([^@\s]+)$/);
    if (!parts) throw new Error("Unsupported action reference; use a reviewed full provider commit pin.");
    const repository = repositoryIdentity(parts[1]);
    const format = Object.hasOwn(contexts, repository) ? contexts[repository] : undefined;
    const pin = { repository, object_format: format, commit_oid: parts[2] };
    validateIdentity(pin);
    pins.push(pin);
  }
  return pins;
}

export async function verifyProviderPins(read, directory = process.cwd()) {
  const workflows = join(directory, ".github/workflows");
  const pins = readdirSync(workflows).filter((name) => /\.ya?ml$/.test(name)).flatMap((name) => workflowPins(readFileSync(join(workflows, name), "utf8")));
  pins.push({ repository: repositoryIdentity(SEVENZIP_VENDOR.repository.replace("https://github.com/", "")), object_format: PROVIDER_FORMATS["github.com/arktronic/sevenzip-wasm"], commit_oid: SEVENZIP_VENDOR.sourceCommit });
  const unique = new Map(pins.map((pin) => [`${pin.repository}@${pin.commit_oid}`, pin]));
  for (const pin of unique.values()) {
    const actual = await resolveRemoteCommit(read, pin.repository, pin.commit_oid, pin.object_format);
    requireMatchingCommitIdentity(actual, pin);
    console.log(`PASS: ${actual.repository} ${actual.object_format} ${actual.commit_oid}`);
  }
  return unique.size;
}
