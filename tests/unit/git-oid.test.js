import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createGitHubReader, isFullGitOid, repositoryIdentity, requireMatchingCommitIdentity, resolveRemoteCommit, SOURCE_REPOSITORY, verifyCheckout, workflowPins } from "../../scripts/git-oid.mjs";

for (const [format, length] of [["sha1", 40], ["sha256", 64]]) {
  test(`full ${format} Git identities reject malformed and cross-format values`, () => {
    const oid = "a".repeat(length);
    assert.equal(isFullGitOid(oid, format), true);
    for (const bad of ["0".repeat(length), oid.slice(1), oid + "a", oid.toUpperCase(), oid + "\n", ` ${oid}`, `sha256:${oid}`, "z".repeat(length), "a".repeat(length === 40 ? 64 : 40)]) assert.equal(isFullGitOid(bad, format), false);
    assert.equal(isFullGitOid(oid, "unknown"), false);
    assert.equal(isFullGitOid(oid, undefined), false);
  });

  test(`real ${format} checkout proves exact commit and repository context`, () => {
    const directory = mkdtempSync(join(tmpdir(), "sbt-oid-"));
    const git = (...args) => execFileSync("git", ["-C", directory, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    try {
      git("init", "--quiet", `--object-format=${format}`);
      git("config", "user.name", "Synthetic Test");
      git("config", "user.email", "test@example.invalid");
      git("remote", "add", "origin", "https://github.com/safesploitOrg/securbrowser-toolkit.git");
      writeFileSync(join(directory, "sample"), "first\n");
      git("add", "sample");
      git("commit", "--quiet", "-m", "First");
      const old = git("rev-parse", "HEAD");
      writeFileSync(join(directory, "sample"), "second\n");
      git("commit", "--quiet", "-am", "Second");
      const oid = git("rev-parse", "HEAD");
      const identity = { repository: SOURCE_REPOSITORY, object_format: format, commit_oid: oid };
      assert.deepEqual(verifyCheckout(directory, identity), identity);
      git("tag", "-a", "synthetic", "-m", "Synthetic tag");
      for (const wrong of [old, git("rev-parse", "HEAD^{tree}"), git("rev-parse", "HEAD:sample"), git("rev-parse", "refs/tags/synthetic"), "f".repeat(length), "0".repeat(length)]) assert.throws(() => verifyCheckout(directory, { ...identity, commit_oid: wrong }));
      assert.throws(() => verifyCheckout(directory, { ...identity, object_format: format === "sha1" ? "sha256" : "sha1" }));
      assert.throws(() => requireMatchingCommitIdentity(identity, { ...identity, repository: "github.com/other/project" }));
      git("remote", "set-url", "origin", "https://github.com/other/project.git");
      assert.throws(() => verifyCheckout(directory, identity), /origin/);
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });
}

test("action pins use independent reviewed provider contexts", () => {
  const sha1 = "a".repeat(40);
  const sha256 = "b".repeat(64);
  const contexts = { "github.com/first/action": "sha1", "github.com/second/action": "sha256" };
  const lines = `- uses: first/action@${sha1}\n- uses: second/action@${sha256}\n`;
  assert.deepEqual(workflowPins(lines, contexts).map((pin) => pin.object_format), ["sha1", "sha256"]);
  for (const invalid of [`first/action@${sha256}`, `second/action@${sha1}`, "first/action@v1", `unknown/action@${sha1}`, `first/action@${"0".repeat(40)}`]) assert.throws(() => workflowPins(`- uses: ${invalid}`, contexts));
  assert.throws(() => repositoryIdentity("../action"));
});

test("remote identity verification fails closed on wrong format, origin, object or unavailable metadata", async () => {
  for (const [format, length] of [["sha1", 40], ["sha256", 64]]) {
    const oid = "a".repeat(length);
    const repo = "github.com/first/action";
    const object = { sha: oid, tree: { sha: "b".repeat(length) }, url: `https://api.github.com/repos/first/action/git/commits/${oid}` };
    const reader = (metadata, commit) => async (_repository, path) => path === "/hash-algorithm" ? metadata : commit;
    assert.deepEqual(await resolveRemoteCommit(reader({ hash_algorithm: format }, object), repo, oid, format), { repository: repo, object_format: format, commit_oid: oid });
    for (const metadata of [null, {}, { hash_algorithm: "unknown" }, { hash_algorithm: format === "sha1" ? "sha256" : "sha1" }]) await assert.rejects(() => resolveRemoteCommit(reader(metadata, object), repo, oid, format));
    for (const commit of [null, { ...object, sha: "c".repeat(length) }, { ...object, url: object.url.replace("first/action", "other/action") }, { ...object, tree: null }]) await assert.rejects(() => resolveRemoteCommit(reader({ hash_algorithm: format }, commit), repo, oid, format));
    await assert.rejects(() => resolveRemoteCommit(async () => { throw new Error("unavailable"); }, repo, oid, format), /unavailable/);
  }
});

test("GitHub reader uses the documented API version and rejects failed metadata requests and wrong origins", async () => {
  const env = { GH_TOKEN: "synthetic-token", GITHUB_API_URL: "https://api.github.com", GITHUB_SERVER_URL: "https://github.com", GITHUB_REPOSITORY: "safesploitOrg/securbrowser-toolkit" };
  const read = createGitHubReader(env, async (url, options) => {
    assert.equal(url, "https://api.github.com/repos/actions/checkout/hash-algorithm");
    assert.equal(options.headers["X-GitHub-Api-Version"], "2026-03-10");
    assert.equal(options.redirect, "error");
    return { ok: false, status: 404 };
  });
  await assert.rejects(() => read("github.com/actions/checkout", "/hash-algorithm"), /HTTP 404/);
  await assert.rejects(() => read("github.com/../action", "/hash-algorithm"));
  await assert.rejects(() => read("github.com/actions/checkout", "/unexpected"));
  assert.throws(() => createGitHubReader({ ...env, GITHUB_API_URL: "https://example.invalid" }));
  assert.throws(() => createGitHubReader({ ...env, GITHUB_REPOSITORY: "other/project" }));
});
