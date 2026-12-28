const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const fs = require("node:fs").promises;
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const { loginCli } = require("../controllers/login");
const { syncCommitsToApi } = require("../controllers/push");

test("loginCli saves token without printing it, and push uses config token with VCS_TOKEN override and 401 handling", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "vcs-login-test-"));
  const repoPath = path.join(tmp, ".apnaGit");
  const commitDir = path.join(repoPath, "commits", "abc123");
  await fs.mkdir(commitDir, { recursive: true });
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

  const authHeadersSeen = [];
  let force401 = false;

  const app = express();
  app.use(express.json());
  app.post("/login", (req, res) => {
    if (req.body.email === "alice@example.com" && req.body.password === "secret123") {
      return res.json({ token: "stored-secret-token", userId: "u1" });
    }
    return res.status(400).json({ message: "Invalid credentials!" });
  });
  app.get("/repo/r1/commits", (req, res) => {
    authHeadersSeen.push(req.headers.authorization);
    if (force401) {
      return res.status(401).json({ message: "Unauthorized" });
    }
    return res.json({
      commits: [],
      pagination: { page: 1, limit: 100, total: 0, totalPages: 1, hasNextPage: false, hasPrevPage: false },
    });
  });
  app.post("/repo/r1/commits", (req, res) => {
    authHeadersSeen.push(req.headers.authorization);
    if (force401) {
      return res.status(401).json({ message: "Unauthorized" });
    }
    return res.status(201).json(req.body);
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const apiUrl = `http://127.0.0.1:${server.address().port}`;

  await fs.writeFile(
    path.join(repoPath, "config.json"),
    JSON.stringify({ author: "alice", apiUrl, repoId: "r1" })
  );

  const origCwd = process.cwd();
  const origLog = console.log;
  const origErr = console.error;
  const origExitCode = process.exitCode;
  const origEnvToken = process.env.VCS_TOKEN;
  const printed = [];
  console.log = (...args) => printed.push(args.join(" "));
  console.error = (...args) => printed.push(args.join(" "));

  try {
    process.chdir(tmp);
    process.exitCode = 0;
    delete process.env.VCS_TOKEN;

    // 1. Login saves token to config.json and never prints it
    const ok = await loginCli("alice@example.com", {
      promptPassword: async () => "secret123",
    });
    assert.equal(ok, true);
    const savedConfig = JSON.parse(await fs.readFile(path.join(repoPath, "config.json"), "utf8"));
    assert.equal(savedConfig.token, "stored-secret-token");
    assert.ok(
      !printed.some((line) => line.includes("stored-secret-token")),
      "Token must never be printed"
    );

    // 2. Push uses stored config.token when VCS_TOKEN is unset
    const result1 = await syncCommitsToApi(repoPath, savedConfig);
    assert.equal(result1.synced, 1);
    assert.equal(authHeadersSeen[0], "Bearer stored-secret-token");

    // 3. VCS_TOKEN overrides stored token
    process.env.VCS_TOKEN = "env-override-token";
    authHeadersSeen.length = 0;
    await syncCommitsToApi(repoPath, savedConfig);
    assert.equal(authHeadersSeen[0], "Bearer env-override-token");

    // 4. 401 prompts user to run login again
    force401 = true;
    await assert.rejects(
      () => syncCommitsToApi(repoPath, savedConfig),
      /run 'login' again/i
    );
  } finally {
    process.chdir(origCwd);
    console.log = origLog;
    console.error = origErr;
    process.exitCode = origExitCode;
    if (origEnvToken !== undefined) {
      process.env.VCS_TOKEN = origEnvToken;
    } else {
      delete process.env.VCS_TOKEN;
    }
    server.close();
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
