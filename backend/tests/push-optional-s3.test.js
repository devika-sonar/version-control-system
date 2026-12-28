const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const fs = require("node:fs").promises;
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const { pushRepo } = require("../controllers/push");

async function setup({ withApi }) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "vcs-push-opt-"));
  const repoPath = path.join(tmp, ".apnaGit");
  const commitDir = path.join(repoPath, "commits", "abc123");
  await fs.mkdir(commitDir, { recursive: true });
  await fs.mkdir(path.join(repoPath, "objects"), { recursive: true });
  await fs.writeFile(
    path.join(commitDir, "commit.json"),
    JSON.stringify({
      id: "abc123",
      parent: null,
      message: "test commit",
      author: "alice",
      date: "2026-10-01T00:00:00.000Z",
      files: [],
    })
  );

  const posted = [];
  let server = null;
  const config = { author: "alice" };

  if (withApi) {
    const app = express();
    app.use(express.json());
    app.get("/repo/r1/commits", (req, res) =>
      res.json({
        commits: [],
        pagination: { page: 1, limit: 100, total: 0, totalPages: 1, hasNextPage: false, hasPrevPage: false },
      })
    );
    app.post("/repo/r1/commits", (req, res) => {
      posted.push(req.body.id);
      res.status(201).json(req.body);
    });
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    config.apiUrl = `http://127.0.0.1:${server.address().port}`;
    config.repoId = "r1";
  }

  await fs.writeFile(path.join(repoPath, "config.json"), JSON.stringify(config));
  return { tmp, posted, server };
}

async function run(tmp, options) {
  const origCwd = process.cwd();
  const origLog = console.log;
  const origErr = console.error;
  const origExit = process.exitCode;
  const origToken = process.env.VCS_TOKEN;
  const origBucket = process.env.S3_BUCKET;
  const origRegion = process.env.AWS_REGION;
  const printed = [];
  process.chdir(tmp);
  console.log = (...a) => printed.push(a.join(" "));
  console.error = (...a) => printed.push(a.join(" "));
  process.exitCode = 0;
  process.env.VCS_TOKEN = "t";
  delete process.env.S3_BUCKET;
  delete process.env.AWS_REGION;
  let exitCode;
  try {
    await pushRepo(options);
    exitCode = process.exitCode;
  } finally {
    process.chdir(origCwd);
    console.log = origLog;
    console.error = origErr;
    process.exitCode = origExit;
    if (origToken === undefined) delete process.env.VCS_TOKEN; else process.env.VCS_TOKEN = origToken;
    if (origBucket !== undefined) process.env.S3_BUCKET = origBucket;
    if (origRegion !== undefined) process.env.AWS_REGION = origRegion;
  }
  return { printed: printed.join("\n"), exitCode };
}

test("push with S3 unset still syncs commit metadata to the API", async () => {
  const { tmp, posted, server } = await setup({ withApi: true });
  const { printed, exitCode } = await run(tmp, {});
  server.close();
  assert.equal(exitCode, 0);
  assert.deepEqual(posted, ["abc123"]);
  assert.match(printed, /S3 not configured/);
  assert.match(printed, /1 synced/);
});

test("push --api-only skips S3 and syncs to the API", async () => {
  const { tmp, posted, server } = await setup({ withApi: true });
  const { printed, exitCode } = await run(tmp, { apiOnly: true });
  server.close();
  assert.equal(exitCode, 0);
  assert.deepEqual(posted, ["abc123"]);
  assert.match(printed, /api-only/);
});

test("push --no-api with S3 unset fails with a clear message", async () => {
  const { tmp, posted, server } = await setup({ withApi: true });
  const { printed, exitCode } = await run(tmp, { api: false });
  server.close();
  assert.equal(exitCode, 1);
  assert.deepEqual(posted, []);
  assert.match(printed, /Nothing was pushed/);
});

test("push with neither S3 nor API configured fails with a clear message", async () => {
  const { tmp } = await setup({ withApi: false });
  const { printed, exitCode } = await run(tmp, {});
  assert.equal(exitCode, 1);
  assert.match(printed, /Nothing was pushed/);
});

test("push sends parent commits to the API before their children, regardless of hash order", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "vcs-push-order-"));
  const repoPath = path.join(tmp, ".apnaGit");
  await fs.mkdir(path.join(repoPath, "objects"), { recursive: true });

  // "aaa" sorts first alphabetically but is the CHILD; "zzz" is the root.
  const commits = [
    { id: "aaa111", parent: "mmm222", date: "2026-10-03T00:00:00.000Z" },
    { id: "mmm222", parent: "zzz333", date: "2026-10-02T00:00:00.000Z" },
    { id: "zzz333", parent: null, date: "2026-10-01T00:00:00.000Z" },
  ];
  for (const c of commits) {
    const dir = path.join(repoPath, "commits", c.id);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      path.join(dir, "commit.json"),
      JSON.stringify({ ...c, message: `commit ${c.id}`, author: "alice", files: [] })
    );
  }

  const known = new Set();
  const order = [];
  const app = express();
  app.use(express.json());
  app.get("/repo/r1/commits", (req, res) =>
    res.json({
      commits: [],
      pagination: { page: 1, limit: 100, total: 0, totalPages: 1, hasNextPage: false, hasPrevPage: false },
    })
  );
  app.post("/repo/r1/commits", (req, res) => {
    if (req.body.parent && !known.has(req.body.parent)) {
      return res.status(400).json({ error: "Parent commit does not exist in this repository." });
    }
    known.add(req.body.id);
    order.push(req.body.id);
    res.status(201).json(req.body);
  });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  await fs.writeFile(
    path.join(repoPath, "config.json"),
    JSON.stringify({ author: "alice", apiUrl: `http://127.0.0.1:${server.address().port}`, repoId: "r1" })
  );

  const { printed, exitCode } = await run(tmp, { apiOnly: true });
  server.close();
  assert.equal(exitCode, 0, printed);
  assert.deepEqual(order, ["zzz333", "mmm222", "aaa111"]);
});
