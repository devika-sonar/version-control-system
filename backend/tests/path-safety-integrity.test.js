const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs").promises;
const os = require("node:os");
const path = require("node:path");

const { safeJoin, storeObject, readObject, sha256 } = require("../utils/vcs");
const { initRepo } = require("../controllers/init");
const { addRepo } = require("../controllers/add");
const { getFileDiff } = require("../controllers/diff");
const awsConfig = require("../config/aws-config");
const { pullRepo } = require("../controllers/pull");

test("safeJoin allows safe relative paths and rejects traversal and absolute paths", () => {
  const root = path.resolve(os.tmpdir(), "safe-root");

  assert.equal(safeJoin(root, "file.txt"), path.join(root, "file.txt"));
  assert.equal(safeJoin(root, "src/nested/index.js"), path.join(root, "src", "nested", "index.js"));
  assert.equal(safeJoin(root, ".", { allowRoot: true }), root);

  for (const bad of [
    "",
    ".",
    "../evil.txt",
    "..\\evil.txt",
    "sub/../../evil.txt",
    "/etc/passwd",
    "\\Windows\\System32",
    "C:\\Windows\\system32\\cmd.exe",
  ]) {
    assert.throws(() => safeJoin(root, bad), /Unsafe path rejected/, `Should reject: ${bad}`);
  }
});

test("readObject throws Corrupted object when blob bytes do not match SHA-256 hash", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "vcs-integrity-"));
  const repoPath = path.join(tmp, ".apnaGit");
  try {
    const { hash } = await storeObject(repoPath, Buffer.from("authentic data"));
    const good = await readObject(repoPath, hash);
    assert.equal(good.toString("utf8"), "authentic data");

    // Tamper with the stored blob
    await fs.writeFile(path.join(repoPath, "objects", hash), Buffer.from("tampered data"));
    await assert.rejects(() => readObject(repoPath, hash), /Corrupted object/);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test("add and diff reject path traversal like ../evil.txt", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "vcs-traversal-"));
  const origCwd = process.cwd();
  const origExitCode = process.exitCode;
  try {
    process.chdir(tmp);
    process.exitCode = 0;
    await initRepo({ author: "alice" });

    await addRepo("../evil.txt");
    assert.equal(process.exitCode, 1);

    await assert.rejects(() => getFileDiff("../evil.txt", tmp), /Unsafe path rejected/);
  } finally {
    process.chdir(origCwd);
    process.exitCode = origExitCode;
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test("pull verifies blob SHA-256 and rejects unsafe S3 keys before writing to disk", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "vcs-pull-integrity-"));
  const origCwd = process.cwd();
  const origExitCode = process.exitCode;
  const origGetS3Config = awsConfig.getS3Config;

  const expectedHash = sha256("expected content");
  let mockKeys = [];
  let mockBody = Buffer.from("corrupted content");

  awsConfig.getS3Config = () => ({
    S3_BUCKET: "mock-bucket",
    region: "us-east-1",
    s3: {
      send: async (cmd) => {
        const name = cmd.constructor.name;
        if (name === "ListObjectsV2Command") {
          const prefix = cmd.input.Prefix || "";
          return {
            Contents: mockKeys.filter((k) => k.startsWith(prefix)).map((Key) => ({ Key })),
            IsTruncated: false,
          };
        }
        if (name === "GetObjectCommand") {
          return { Body: { transformToByteArray: async () => new Uint8Array(mockBody) } };
        }
        throw new Error(`Unexpected command: ${name}`);
      },
    },
  });

  const errors = [];
  const origErr = console.error;
  console.error = (...args) => errors.push(args.join(" "));

  try {
    process.chdir(tmp);
    process.exitCode = 0;
    await initRepo({ author: "alice" });

    // 1. Corrupted blob must fail and NOT be written to .apnaGit/objects
    mockKeys = [`objects/${expectedHash}`];
    mockBody = Buffer.from("tampered remote bytes");
    await pullRepo();
    assert.equal(process.exitCode, 1);
    assert.ok(errors.some((e) => /Corrupted object/.test(e)), `Expected corrupted error, got: ${errors.join("; ")}`);
    await assert.rejects(() => fs.access(path.join(tmp, ".apnaGit", "objects", expectedHash)));

    // 2. Unsafe S3 key containing traversal must fail and NOT write outside .apnaGit
    errors.length = 0;
    process.exitCode = 0;
    mockKeys = ["commits/../evil.txt"];
    mockBody = Buffer.from("evil");
    await pullRepo();
    assert.equal(process.exitCode, 1);
    assert.ok(errors.some((e) => /Unsafe path rejected/.test(e)), `Expected unsafe path error, got: ${errors.join("; ")}`);
    await assert.rejects(() => fs.access(path.join(tmp, "evil.txt")));
  } finally {
    console.error = origErr;
    awsConfig.getS3Config = origGetS3Config;
    process.chdir(origCwd);
    process.exitCode = origExitCode;
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
