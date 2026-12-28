const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs").promises;
const os = require("node:os");
const path = require("node:path");

const { initRepo } = require("../controllers/init");
const { addRepo } = require("../controllers/add");
const { commitRepo } = require("../controllers/commit");
const { checkoutRepo } = require("../controllers/checkout");
const { revertRepo } = require("../controllers/revert");
const { pullRepo, isFastForward } = require("../controllers/pull");
const { readHead, writeHead, computeCommitId, sha256 } = require("../utils/vcs");
const awsConfig = require("../config/aws-config");

test("checkout previews writes/deletes, requires --force, removes extra tracked files, and moves HEAD", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "vcs-checkout-"));
  const origCwd = process.cwd();
  const origExitCode = process.exitCode;
  const origLog = console.log;
  const origErr = console.error;
  const origWarn = console.warn;
  const logs = [];
  const warns = [];
  console.log = (...args) => logs.push(args.join(" "));
  console.error = (...args) => logs.push(args.join(" "));
  console.warn = (...args) => warns.push(args.join(" "));

  try {
    process.chdir(tmp);
    process.exitCode = 0;

    await initRepo({ author: "alice" });
    await fs.writeFile(path.join(tmp, "base.txt"), "v1\n");
    await addRepo("base.txt");
    const c1 = await commitRepo("c1", { date: "2026-01-01T00:00:00.000Z" });

    await fs.writeFile(path.join(tmp, "base.txt"), "v2\n");
    await fs.writeFile(path.join(tmp, "extra.txt"), "added in c2\n");
    await addRepo(".");
    const c2 = await commitRepo("c2", { date: "2026-01-02T00:00:00.000Z" });

    // Create an untracked file that checkout must leave alone
    await fs.writeFile(path.join(tmp, "untracked.txt"), "keep me\n");

    // 1. Dry checkout without --force
    logs.length = 0;
    await checkoutRepo(c1.id.slice(0, 7));
    assert.equal(process.exitCode, 1);
    assert.ok(logs.some((l) => l.includes("base.txt")));
    assert.ok(logs.some((l) => l.includes("extra.txt")));
    assert.equal(await readHead(path.join(tmp, ".apnaGit")), c2.id);
    assert.equal(await fs.readFile(path.join(tmp, "base.txt"), "utf8"), "v2\n");
    await fs.access(path.join(tmp, "extra.txt"));

    // 2. Checkout with --force restores c1, deletes extra.txt, leaves untracked.txt, moves HEAD
    process.exitCode = 0;
    await checkoutRepo(c1.id.slice(0, 7), { force: true });
    assert.equal(process.exitCode, 0);
    assert.equal(await readHead(path.join(tmp, ".apnaGit")), c1.id);
    assert.equal(await fs.readFile(path.join(tmp, "base.txt"), "utf8"), "v1\n");
    await assert.rejects(() => fs.access(path.join(tmp, "extra.txt")));
    assert.equal(await fs.readFile(path.join(tmp, "untracked.txt"), "utf8"), "keep me\n");

    // 3. Deprecated revert alias prints deprecation notice and delegates to checkout
    await revertRepo(c2.id.slice(0, 7), { force: true });
    assert.ok(warns.some((w) => /deprecated/i.test(w)));
    assert.equal(await readHead(path.join(tmp, ".apnaGit")), c2.id);
    assert.equal(await fs.readFile(path.join(tmp, "extra.txt"), "utf8"), "added in c2\n");
  } finally {
    console.log = origLog;
    console.error = origErr;
    console.warn = origWarn;
    process.chdir(origCwd);
    process.exitCode = origExitCode;
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test("pull fast-forwards HEAD when ancestor and stops without changing HEAD on diverged history", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "vcs-pull-ff-"));
  const repoPath = path.join(tmp, ".apnaGit");
  const origCwd = process.cwd();
  const origExitCode = process.exitCode;
  const origGetS3Config = awsConfig.getS3Config;
  const origErr = console.error;
  const errs = [];
  console.error = (...args) => errs.push(args.join(" "));

  const fileContent = Buffer.from("hello\n");
  const fileHash = sha256(fileContent);

  const c1 = {
    id: computeCommitId({
      files: [{ name: "a.txt", hash: fileHash }],
      message: "c1",
      parent: null,
      date: "2026-01-01T00:00:00.000Z",
    }),
    parent: null,
    message: "c1",
    author: "alice",
    date: "2026-01-01T00:00:00.000Z",
    files: [{ name: "a.txt", hash: fileHash }],
  };

  const c2 = {
    id: computeCommitId({
      files: [{ name: "a.txt", hash: fileHash }],
      message: "c2",
      parent: c1.id,
      date: "2026-01-02T00:00:00.000Z",
    }),
    parent: c1.id,
    message: "c2",
    author: "alice",
    date: "2026-01-02T00:00:00.000Z",
    files: [{ name: "a.txt", hash: fileHash }],
  };

  const cLocalOther = {
    id: computeCommitId({
      files: [{ name: "a.txt", hash: fileHash }],
      message: "local-branch",
      parent: c1.id,
      date: "2026-01-03T00:00:00.000Z",
    }),
    parent: c1.id,
    message: "local-branch",
    author: "bob",
    date: "2026-01-03T00:00:00.000Z",
    files: [{ name: "a.txt", hash: fileHash }],
  };

  const remoteStore = new Map([
    [`objects/${fileHash}`, fileContent],
    [`commits/${c1.id}/commit.json`, Buffer.from(JSON.stringify(c1))],
    [`commits/${c2.id}/commit.json`, Buffer.from(JSON.stringify(c2))],
    ["HEAD", Buffer.from(`${c2.id}\n`)],
  ]);

  awsConfig.getS3Config = () => ({
    S3_BUCKET: "mock-bucket",
    region: "us-east-1",
    s3: {
      send: async (cmd) => {
        const name = cmd.constructor.name;
        if (name === "ListObjectsV2Command") {
          const prefix = cmd.input.Prefix || "";
          return {
            Contents: Array.from(remoteStore.keys())
              .filter((k) => k.startsWith(prefix))
              .map((Key) => ({ Key })),
            IsTruncated: false,
          };
        }
        if (name === "GetObjectCommand") {
          const buf = remoteStore.get(cmd.input.Key);
          return { Body: { transformToByteArray: async () => new Uint8Array(buf) } };
        }
        throw new Error(`Unexpected command: ${name}`);
      },
    },
  });

  try {
    process.chdir(tmp);
    process.exitCode = 0;
    await initRepo({ author: "alice" });

    // 1. Seed local HEAD at c1, pull remote c2 (fast-forward)
    await writeHead(repoPath, c1.id);
    await pullRepo();
    assert.equal(process.exitCode, 0);
    assert.equal(await readHead(repoPath), c2.id);
    assert.equal(await isFastForward(repoPath, c1.id, c2.id), true);

    // 2. Move local HEAD to diverged commit cLocalOther, pull remote c2 -> refuse HEAD update
    await fs.mkdir(path.join(repoPath, "commits", cLocalOther.id), { recursive: true });
    await fs.writeFile(
      path.join(repoPath, "commits", cLocalOther.id, "commit.json"),
      JSON.stringify(cLocalOther)
    );
    await writeHead(repoPath, cLocalOther.id);

    errs.length = 0;
    process.exitCode = 0;
    await pullRepo();
    assert.equal(process.exitCode, 1);
    assert.ok(errs.some((e) => /diverged/i.test(e)));
    assert.equal(await readHead(repoPath), cLocalOther.id);
  } finally {
    console.error = origErr;
    awsConfig.getS3Config = origGetS3Config;
    process.chdir(origCwd);
    process.exitCode = origExitCode;
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
