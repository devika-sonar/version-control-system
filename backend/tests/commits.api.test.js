const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const http = require("node:http");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET_KEY = "commit-api-test-secret";

const Commit = require("../models/commitModel");
const Repository = require("../models/repoModel");
const User = require("../models/userModel");
const commitRouter = require("../routes/commit.router");

function createTestServer() {
  const app = express();
  app.use(express.json());
  app.use("/", commitRouter);
  const server = http.createServer(app);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test("POST /repo/:repoId/commits, GET /repo/:repoId/commits, and GET /user/:userId/activity", async () => {
  const ownerId = new mongoose.Types.ObjectId().toString();
  const otherUserId = new mongoose.Types.ObjectId().toString();
  const repoId = new mongoose.Types.ObjectId().toString();

  const ownerToken = jwt.sign({ id: ownerId }, process.env.JWT_SECRET_KEY, { expiresIn: "1h" });
  const otherToken = jwt.sign({ id: otherUserId }, process.env.JWT_SECRET_KEY, { expiresIn: "1h" });

  // In-memory backing store for stubbed Mongoose models
  const commitsStore = [];

  const origRepoFindById = Repository.findById;
  const origUserFindById = User.findById;
  const origCommitFindOne = Commit.findOne;
  const origCommitSave = Commit.prototype.save;
  const origCommitFind = Commit.find;
  const origCommitCount = Commit.countDocuments;
  const origCommitAggregate = Commit.aggregate;

  Repository.findById = async (id) =>
    id === repoId
      ? { _id: new mongoose.Types.ObjectId(repoId), owner: new mongoose.Types.ObjectId(ownerId) }
      : null;

  User.findById = (id) => ({
    select: async () => (id === ownerId ? { _id: ownerId } : null),
  });

  Commit.findOne = async (query) =>
    commitsStore.find(
      (c) => c.repository.toString() === query.repository && c.hash === query.hash
    ) || null;

  Commit.prototype.save = async function () {
    const doc = {
      _id: new mongoose.Types.ObjectId(),
      repository: this.repository,
      hash: this.hash,
      parent: this.parent,
      message: this.message,
      author: { _id: this.author, username: "alice", email: "alice@example.com" },
      date: this.date,
      fileCount: this.fileCount,
      files: this.files,
      createdAt: new Date(),
    };
    commitsStore.push(doc);
    return doc;
  };

  Commit.find = (query) => {
    let items = commitsStore.filter((c) => c.repository.toString() === query.repository);
    let skipN = 0;
    let limitN = items.length;
    const chain = {
      sort() {
        items = [...items].sort((a, b) => new Date(b.date) - new Date(a.date));
        return chain;
      },
      skip(n) {
        skipN = n;
        return chain;
      },
      limit(n) {
        limitN = n;
        return chain;
      },
      populate: async () => items.slice(skipN, skipN + limitN),
    };
    return chain;
  };

  Commit.countDocuments = async (query) =>
    commitsStore.filter((c) => c.repository.toString() === query.repository).length;

  Commit.aggregate = async () => {
    const byDay = new Map();
    for (const c of commitsStore) {
      const day = new Date(c.date).toISOString().slice(0, 10);
      byDay.set(day, (byDay.get(day) || 0) + 1);
    }
    return Array.from(byDay.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([_id, count]) => ({ _id, count }));
  };

  const { server, baseUrl } = await createTestServer();

  try {
    const payload1 = {
      id: "a".repeat(64),
      parent: null,
      message: "Initial commit",
      date: "2026-10-01T10:00:00.000Z",
      fileCount: 2,
      files: [
        { name: "README.md", hash: "1".repeat(64) },
        { name: "index.js", hash: "2".repeat(64) },
      ],
    };

    // 1. Unauthenticated POST -> 401
    const unauthRes = await fetch(`${baseUrl}/repo/${repoId}/commits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload1),
    });
    assert.equal(unauthRes.status, 401);

    // 2. Non-owner POST -> 403
    const forbiddenRes = await fetch(`${baseUrl}/repo/${repoId}/commits`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${otherToken}`,
      },
      body: JSON.stringify(payload1),
    });
    assert.equal(forbiddenRes.status, 403);

    // 3. Owner POST -> 201
    const create1 = await fetch(`${baseUrl}/repo/${repoId}/commits`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify(payload1),
    });
    assert.equal(create1.status, 201);
    const createdDoc1 = await create1.json();
    assert.equal(createdDoc1.hash, payload1.id);
    assert.equal(createdDoc1.fileCount, 2);

    // 4. Duplicate commit POST -> 409
    const dupRes = await fetch(`${baseUrl}/repo/${repoId}/commits`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify(payload1),
    });
    assert.equal(dupRes.status, 409);

    // 5. Add two more commits on the same/later dates for pagination & activity tests
    for (const payload of [
      {
        id: "b".repeat(64),
        parent: payload1.id,
        message: "Second commit",
        date: "2026-10-01T14:00:00.000Z",
        fileCount: 2,
      },
      {
        id: "c".repeat(64),
        parent: "b".repeat(64),
        message: "Third commit",
        date: "2026-10-03T09:00:00.000Z",
        fileCount: 3,
      },
    ]) {
      const res = await fetch(`${baseUrl}/repo/${repoId}/commits`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify(payload),
      });
      assert.equal(res.status, 201);
    }

    // 6. Paginated GET newest first
    const page1Res = await fetch(`${baseUrl}/repo/${repoId}/commits?page=1&limit=2`);
    assert.equal(page1Res.status, 200);
    const page1 = await page1Res.json();
    assert.equal(page1.commits.length, 2);
    assert.equal(page1.commits[0].message, "Third commit");
    assert.equal(page1.commits[1].message, "Second commit");
    assert.equal(page1.pagination.total, 3);
    assert.equal(page1.pagination.totalPages, 2);
    assert.equal(page1.pagination.hasNextPage, true);
    assert.equal(page1.pagination.hasPrevPage, false);

    // 7. User activity endpoint
    const activityRes = await fetch(`${baseUrl}/user/${ownerId}/activity`);
    assert.equal(activityRes.status, 200);
    const activityData = await activityRes.json();
    assert.equal(activityData.totalCommits, 3);
    assert.deepEqual(activityData.activity, [
      { date: "2026-10-01", count: 2 },
      { date: "2026-10-03", count: 1 },
    ]);
  } finally {
    Repository.findById = origRepoFindById;
    User.findById = origUserFindById;
    Commit.findOne = origCommitFindOne;
    Commit.prototype.save = origCommitSave;
    Commit.find = origCommitFind;
    Commit.countDocuments = origCommitCount;
    Commit.aggregate = origCommitAggregate;
    server.close();
  }
});
