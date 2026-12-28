const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const http = require("node:http");
const helmet = require("helmet");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET_KEY = "security-cascade-test-secret";

const User = require("../models/userModel");
const Repository = require("../models/repoModel");
const Issue = require("../models/issueModel");
const Commit = require("../models/commitModel");
const userRouter = require("../routes/user.router");
const repoRouter = require("../routes/repo.router");

function createTestServer() {
  const app = express();
  app.use(helmet());
  app.use(express.json());
  app.use("/", userRouter);
  app.use("/", repoRouter);
  const server = http.createServer(app);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({ server, baseUrl: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

test("GET /allUsers requires auth and projects only _id and username, and helmet headers are present", async () => {
  const userId = new mongoose.Types.ObjectId().toString();
  const token = jwt.sign({ id: userId }, process.env.JWT_SECRET_KEY, { expiresIn: "1h" });

  const origUserFind = User.find;
  let capturedProjection = null;
  User.find = () => ({
    select: async (proj) => {
      capturedProjection = proj;
      return [{ _id: userId, username: "alice" }];
    },
  });

  const { server, baseUrl } = await createTestServer();
  try {
    const unauth = await fetch(`${baseUrl}/allUsers`);
    assert.equal(unauth.status, 401);
    assert.equal(unauth.headers.get("x-content-type-options"), "nosniff");

    const authed = await fetch(`${baseUrl}/allUsers`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(authed.status, 200);
    assert.equal(capturedProjection, "_id username");
    const users = await authed.json();
    assert.deepEqual(users, [{ _id: userId, username: "alice" }]);
  } finally {
    User.find = origUserFind;
    server.close();
  }
});

test("POST /login is rate limited after 10 requests per 15 minutes", async () => {
  const origUserFindOne = User.findOne;
  User.findOne = async () => null;

  const { server, baseUrl } = await createTestServer();
  try {
    for (let i = 1; i <= 10; i++) {
      const res = await fetch(`${baseUrl}/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "nobody@example.com", password: "password123" }),
      });
      assert.equal(res.status, 400, `Request ${i} should reach login handler`);
    }

    const blocked = await fetch(`${baseUrl}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "nobody@example.com", password: "password123" }),
    });
    assert.equal(blocked.status, 429);
  } finally {
    User.findOne = origUserFindOne;
    server.close();
  }
});

test("deleting a repository cascades to issues, commits, and starRepos", async () => {
  const ownerId = new mongoose.Types.ObjectId().toString();
  const repoId = new mongoose.Types.ObjectId().toString();
  const token = jwt.sign({ id: ownerId }, process.env.JWT_SECRET_KEY, { expiresIn: "1h" });

  const calls = [];
  const origRepoFindById = Repository.findById;
  const origRepoFindByIdAndDelete = Repository.findByIdAndDelete;
  const origIssueDeleteMany = Issue.deleteMany;
  const origCommitDeleteMany = Commit.deleteMany;
  const origUserFindByIdAndUpdate = User.findByIdAndUpdate;
  const origUserUpdateMany = User.updateMany;

  Repository.findById = async () => ({
    _id: new mongoose.Types.ObjectId(repoId),
    owner: new mongoose.Types.ObjectId(ownerId),
  });
  Repository.findByIdAndDelete = async () => ({
    _id: new mongoose.Types.ObjectId(repoId),
    owner: new mongoose.Types.ObjectId(ownerId),
  });
  Issue.deleteMany = async (q) => calls.push(["Issue.deleteMany", q]);
  Commit.deleteMany = async (q) => calls.push(["Commit.deleteMany", q]);
  User.findByIdAndUpdate = async (id, u) => calls.push(["User.findByIdAndUpdate", id.toString(), u]);
  User.updateMany = async (q, u) => calls.push(["User.updateMany", q, u]);

  const { server, baseUrl } = await createTestServer();
  try {
    const res = await fetch(`${baseUrl}/repo/delete/${repoId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 200);
    assert.ok(calls.some(([op]) => op === "Issue.deleteMany"));
    assert.ok(calls.some(([op]) => op === "Commit.deleteMany"));
    assert.ok(calls.some(([op]) => op === "User.findByIdAndUpdate"));
    assert.ok(calls.some(([op, q]) => op === "User.updateMany" && q.starRepos));
  } finally {
    Repository.findById = origRepoFindById;
    Repository.findByIdAndDelete = origRepoFindByIdAndDelete;
    Issue.deleteMany = origIssueDeleteMany;
    Commit.deleteMany = origCommitDeleteMany;
    User.findByIdAndUpdate = origUserFindByIdAndUpdate;
    User.updateMany = origUserUpdateMany;
    server.close();
  }
});

test("deleting a user cascades to their repos, issues, commits, followedUsers, and starRepos", async () => {
  const userId = new mongoose.Types.ObjectId().toString();
  const repoId1 = new mongoose.Types.ObjectId();
  const repoId2 = new mongoose.Types.ObjectId();
  const token = jwt.sign({ id: userId }, process.env.JWT_SECRET_KEY, { expiresIn: "1h" });

  const calls = [];
  const origUserDeleteOne = User.deleteOne;
  const origUserUpdateMany = User.updateMany;
  const origRepoFind = Repository.find;
  const origRepoDeleteMany = Repository.deleteMany;
  const origIssueDeleteMany = Issue.deleteMany;
  const origCommitDeleteMany = Commit.deleteMany;

  User.deleteOne = async () => ({ deletedCount: 1 });
  User.updateMany = async (q, u) => calls.push(["User.updateMany", q, u]);
  Repository.find = () => ({
    select: async () => [{ _id: repoId1 }, { _id: repoId2 }],
  });
  Repository.deleteMany = async (q) => calls.push(["Repository.deleteMany", q]);
  Issue.deleteMany = async (q) => calls.push(["Issue.deleteMany", q]);
  Commit.deleteMany = async (q) => calls.push(["Commit.deleteMany", q]);

  const { server, baseUrl } = await createTestServer();
  try {
    const res = await fetch(`${baseUrl}/deleteProfile/${userId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 200);
    assert.ok(calls.some(([op, q]) => op === "Commit.deleteMany" && q.author === userId));
    assert.ok(calls.some(([op, q]) => op === "Commit.deleteMany" && q.repository?.$in?.length === 2));
    assert.ok(calls.some(([op, q]) => op === "Issue.deleteMany" && q.repository?.$in?.length === 2));
    assert.ok(calls.some(([op, q]) => op === "Repository.deleteMany" && q._id?.$in?.length === 2));
    assert.ok(calls.some(([op, q]) => op === "User.updateMany" && q.followedUsers === userId));
    assert.ok(calls.some(([op, q]) => op === "User.updateMany" && q.starRepos?.$in?.length === 2));
  } finally {
    User.deleteOne = origUserDeleteOne;
    User.updateMany = origUserUpdateMany;
    Repository.find = origRepoFind;
    Repository.deleteMany = origRepoDeleteMany;
    Issue.deleteMany = origIssueDeleteMany;
    Commit.deleteMany = origCommitDeleteMany;
    server.close();
  }
});
