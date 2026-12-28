const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs").promises;
const os = require("node:os");
const path = require("node:path");

const {
  sha256,
  computeCommitId,
  readHead,
  readCommit,
  resolveCommitPrefix,
  computeLineDiff,
} = require("../utils/vcs");
const { initRepo } = require("../controllers/init");
const { addRepo } = require("../controllers/add");
const { rmRepo } = require("../controllers/rm");
const { commitRepo } = require("../controllers/commit");
const { getCommitHistory } = require("../controllers/log");
const { getRepoStatus } = require("../controllers/status");
const { getFileDiff } = require("../controllers/diff");
const { revertRepo } = require("../controllers/revert");

async function makeTempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), "vcs-test-"));
}

async function withCwd(dir, fn) {
  const originalCwd = process.cwd();
  const originalExitCode = process.exitCode;
  process.exitCode = 0;
  process.chdir(dir);
  try {
    return await fn();
  } finally {
    process.chdir(originalCwd);
    process.exitCode = originalExitCode;
  }
}

test("SHA-256 hashing and computeCommitId are deterministic and sensitive to inputs", () => {
  const files = [
    { name: "b.txt", hash: sha256("beta") },
    { name: "a.txt", hash: sha256("alpha") },
  ];
  const filesReversed = [files[1], files[0]];
  const date = "2026-01-01T00:00:00.000Z";

  const id1 = computeCommitId({ files, message: "init", parent: null, date });
  const id2 = computeCommitId({ files: filesReversed, message: "init", parent: null, date });
  const idDiffMsg = computeCommitId({ files, message: "other", parent: null, date });
  const idDiffParent = computeCommitId({ files, message: "init", parent: "abc123", date });
  const idDiffDate = computeCommitId({
    files,
    message: "init",
    parent: null,
    date: "2026-01-02T00:00:00.000Z",
  });

  assert.equal(id1.length, 64);
  assert.equal(id1, id2);
  assert.notEqual(id1, idDiffMsg);
  assert.notEqual(id1, idDiffParent);
  assert.notEqual(id1, idDiffDate);
});

test("computeLineDiff produces accurate add, remove, and equal operations", () => {
  const oldText = "line1\nline2\nline3\n";
  const newText = "line1\nline2-edited\nline3\nline4\n";

  const ops = computeLineDiff(oldText, newText);
  assert.deepEqual(ops, [
    { type: "equal", text: "line1" },
    { type: "remove", text: "line2" },
    { type: "add", text: "line2-edited" },
    { type: "equal", text: "line3" },
    { type: "add", text: "line4" },
  ]);
});

test("content-addressed commits reuse identical object blobs and maintain HEAD + parent chain", async () => {
  const tmp = await makeTempDir();
  try {
    await withCwd(tmp, async () => {
      await initRepo({ author: "alice" });
      await fs.writeFile(path.join(tmp, "a.txt"), "hello world\n");
      await fs.writeFile(path.join(tmp, "b.txt"), "unchanged file\n");

      await addRepo(".");
      const c1 = await commitRepo("First commit", { date: "2026-01-01T10:00:00.000Z" });
      assert.ok(c1);
      assert.equal(c1.parent, null);
      assert.equal(c1.author, "alice");
      assert.equal(c1.files.length, 2);

      const objectsAfterC1 = await fs.readdir(path.join(tmp, ".apnaGit", "objects"));
      assert.equal(objectsAfterC1.length, 2);

      // Re-stage unchanged b.txt and modified a.txt
      await fs.writeFile(path.join(tmp, "a.txt"), "hello v2\n");
      await addRepo("a.txt");
      await addRepo("b.txt");
      const c2 = await commitRepo("Second commit", { date: "2026-01-02T10:00:00.000Z" });

      assert.equal(c2.parent, c1.id);
      const bInC1 = c1.files.find((f) => f.name === "b.txt").hash;
      const bInC2 = c2.files.find((f) => f.name === "b.txt").hash;
      assert.equal(bInC1, bInC2);

      // Only one new blob (a.txt v2) should be added; b.txt was reused
      const objectsAfterC2 = await fs.readdir(path.join(tmp, ".apnaGit", "objects"));
      assert.equal(objectsAfterC2.length, 3);

      const head = await readHead(path.join(tmp, ".apnaGit"));
      assert.equal(head, c2.id);

      const history = await getCommitHistory(tmp);
      assert.deepEqual(
        history.map((c) => c.id),
        [c2.id, c1.id]
      );
      assert.equal((await readCommit(path.join(tmp, ".apnaGit"), c2.id)).message, "Second commit");
    });
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test("status reports staged, modified, and new files accurately", async () => {
  const tmp = await makeTempDir();
  try {
    await withCwd(tmp, async () => {
      await initRepo({ author: "bob" });
      await fs.writeFile(path.join(tmp, "tracked.txt"), "v1\n");
      await fs.writeFile(path.join(tmp, "to-stage.txt"), "s1\n");
      await addRepo(".");
      await commitRepo("Base commit", { date: "2026-01-01T00:00:00.000Z" });

      await fs.writeFile(path.join(tmp, "tracked.txt"), "v2\n");
      await fs.writeFile(path.join(tmp, "to-stage.txt"), "s2\n");
      await addRepo("to-stage.txt");
      await fs.writeFile(path.join(tmp, "brand-new.txt"), "new\n");

      const status = await getRepoStatus(tmp);
      assert.deepEqual(status.staged, ["to-stage.txt"]);
      assert.deepEqual(status.modified, ["tracked.txt"]);
      assert.deepEqual(status.new, ["brand-new.txt"]);
    });
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test("diff compares working directory file with HEAD commit", async () => {
  const tmp = await makeTempDir();
  try {
    await withCwd(tmp, async () => {
      await initRepo({ author: "carol" });
      await fs.writeFile(path.join(tmp, "notes.txt"), "alpha\nbeta\n");
      await addRepo("notes.txt");
      await commitRepo("Add notes", { date: "2026-01-01T00:00:00.000Z" });

      await fs.writeFile(path.join(tmp, "notes.txt"), "alpha\ngamma\n");
      const diff = await getFileDiff("notes.txt", tmp);

      assert.equal(diff.fileName, "notes.txt");
      assert.deepEqual(diff.ops, [
        { type: "equal", text: "alpha" },
        { type: "remove", text: "beta" },
        { type: "add", text: "gamma" },
      ]);
    });
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test("revert supports unique 7-char short hash prefixes and refuses ambiguous prefixes", async () => {
  const tmp = await makeTempDir();
  try {
    await withCwd(tmp, async () => {
      await initRepo({ author: "dave" });
      await fs.writeFile(path.join(tmp, "file.txt"), "version-1\n");
      await addRepo("file.txt");
      const c1 = await commitRepo("First", { date: "2026-01-01T00:00:00.000Z" });

      await fs.writeFile(path.join(tmp, "file.txt"), "version-2\n");
      await addRepo("file.txt");
      await commitRepo("Second", { date: "2026-01-02T00:00:00.000Z" });

      // Revert to c1 using 7-character prefix with --force
      await revertRepo(c1.id.slice(0, 7), { force: true });
      const content = await fs.readFile(path.join(tmp, "file.txt"), "utf8");
      assert.equal(content, "version-1\n");

      // Create two synthetic commits sharing the same prefix to verify ambiguity refusal
      const repoPath = path.join(tmp, ".apnaGit");
      await fs.mkdir(path.join(repoPath, "commits", "deadbeef1111"), { recursive: true });
      await fs.mkdir(path.join(repoPath, "commits", "deadbeef2222"), { recursive: true });

      await assert.rejects(
        () => resolveCommitPrefix(repoPath, "deadbee"),
        /Ambiguous commit prefix/
      );
    });
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test("status reports deleted files, rm stages deletion, and commit drops removed files", async () => {
  const tmp = await makeTempDir();
  try {
    await withCwd(tmp, async () => {
      await initRepo({ author: "eve" });
      await fs.writeFile(path.join(tmp, "keep.txt"), "stay\n");
      await fs.writeFile(path.join(tmp, "drop.txt"), "bye\n");
      await fs.writeFile(path.join(tmp, "manual-del.txt"), "gone\n");
      await addRepo(".");
      const c1 = await commitRepo("Initial", { date: "2026-01-01T00:00:00.000Z" });
      assert.equal(c1.files.length, 3);

      // Manually delete one file from working tree without rm
      await fs.rm(path.join(tmp, "manual-del.txt"));

      // Remove tracked file using rm
      await rmRepo("drop.txt");
      await assert.rejects(() => fs.access(path.join(tmp, "drop.txt")));

      const statusBeforeCommit = await getRepoStatus(tmp);
      assert.deepEqual(statusBeforeCommit.deleted, ["drop.txt", "manual-del.txt"]);
      assert.deepEqual(statusBeforeCommit.stagedDeletions, ["drop.txt"]);

      // Commit with only staged deletions (no modified/new files in staging/)
      const c2 = await commitRepo("Remove drop.txt", { date: "2026-01-02T00:00:00.000Z" });
      assert.ok(c2);
      assert.deepEqual(
        c2.files.map((f) => f.name),
        ["keep.txt", "manual-del.txt"]
      );

      // Deleted file must stay excluded in status.stagedDeletions after commit
      const statusAfterCommit = await getRepoStatus(tmp);
      assert.deepEqual(statusAfterCommit.stagedDeletions, []);
      assert.deepEqual(statusAfterCommit.deleted, ["manual-del.txt"]);

      // Re-adding after rm cancels staged deletion
      await rmRepo("manual-del.txt");
      await fs.writeFile(path.join(tmp, "manual-del.txt"), "restored\n");
      await addRepo("manual-del.txt");
      const statusAfterReAdd = await getRepoStatus(tmp);
      assert.deepEqual(statusAfterReAdd.stagedDeletions, []);
      assert.deepEqual(statusAfterReAdd.staged, ["manual-del.txt"]);
    });
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
