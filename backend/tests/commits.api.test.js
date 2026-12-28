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
const { computeCommitId } = require("../utils/commitHash");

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

function buildCommitPayload({ parent = null, message, date, files = [] }) {
  const id = computeCommitId({ files, message, parent, date });
  return {
    id,
    parent,
    message,
    date,
    fileCount: files.length,
    files,
  };
}

test("POST /repo/:repoId/commits, GET /repo/:repoId/commits, and GET /user/:userId/activity", async () => {
  const ownerId = new mongoose.Types.ObjectId().toString();
  const otherUserId = new mongoose.Types.ObjectId().toString();
  const repoId = new mongoose.Types.ObjectId().toString();

  const ownerToken = jwt.sign({ id: ownerId }, process.env.JWT_SECRET_KEY, { expiresIn: "1h" });
  const otherToken = jwt.sign({ id: otherUserId }, process.env.JWT_SECRET_KEY, { expiresIn: "1h" });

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
    const now = Date.now();
    const day1 = new Date(now - 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const day2 = new Date(now - 1 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    const payload1 = buildCommitPayload({
      parent: null,
      message: "Initial commit",
      date: `${day1}T10:00:00.000Z`,
      files: [
        { name: "README.md", hash: "1".repeat(64) },
        { name: "index.js", hash: "2".repeat(64) },
      ],
    });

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

    // 3. Hash mismatch -> 400
    const badHashRes = await fetch(`${baseUrl}/repo/${repoId}/commits`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({ ...payload1, id: "f".repeat(64) }),
    });
    assert.equal(badHashRes.status, 400);

    // 4. Future date (>5m clock skew) -> 400
    const futurePayload = buildCommitPayload({
      parent: null,
      message: "From the future",
      date: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      files: [],
    });
    const futureRes = await fetch(`${baseUrl}/repo/${repoId}/commits`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify(futurePayload),
    });
    assert.equal(futureRes.status, 400);

    // 5. Missing parent commit -> 400
    const orphanPayload = buildCommitPayload({
      parent: "9".repeat(64),
      message: "Orphan commit",
      date: `${day1}T12:00:00.000Z`,
      files: [],
    });
    const orphanRes = await fetch(`${baseUrl}/repo/${repoId}/commits`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify(orphanPayload),
    });
    assert.equal(orphanRes.status, 400);

    // 6. Owner POST valid commit -> 201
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

    // 7. Duplicate commit POST -> 409
    const dupRes = await fetch(`${baseUrl}/repo/${repoId}/commits`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify(payload1),
    });
    assert.equal(dupRes.status, 409);

    // 8. Date earlier than parent commit -> 400
    const earlierPayload = buildCommitPayload({
      parent: payload1.id,
      message: "Time traveler",
      date: `${day1}T08:00:00.000Z`,
      files: [],
    });
    const earlierRes = await fetch(`${baseUrl}/repo/${repoId}/commits`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify(earlierPayload),
    });
    assert.equal(earlierRes.status, 400);

    // 9. Add two more valid commits (second within 2m clock skew test as third)
    const payload2 = buildCommitPayload({
      parent: payload1.id,
      message: "Second commit",
      date: `${day1}T14:00:00.000Z`,
      files: [
        { name: "README.md", hash: "1".repeat(64) },
        { name: "index.js", hash: "3".repeat(64) },
      ],
    });
    const payload3 = buildCommitPayload({
      parent: payload2.id,
      message: "Third commit",
      date: `${day2}T09:00:00.000Z`,
      files: [
        { name: "README.md", hash: "1".repeat(64) },
        { name: "index.js", hash: "3".repeat(64) },
        { name: "app.js", hash: "4".repeat(64) },
      ],
    });

    for (const payload of [payload2, payload3]) {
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

    // 10. Small clock skew (+2 minutes) is accepted -> 201
    const skewPayload = buildCommitPayload({
      parent: payload3.id,
      message: "Clock skew commit",
      date: new Date(Date.now() + 2 * 60 * 1000).toISOString(),
      files: payload3.files,
    });
    const skewRes = await fetch(`${baseUrl}/repo/${repoId}/commits`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify(skewPayload),
    });
    assert.equal(skewRes.status, 201);

    // 11. Paginated GET newest first
    const page1Res = await fetch(`${baseUrl}/repo/${repoId}/commits?page=1&limit=2`);
    assert.equal(page1Res.status, 200);
    const page1 = await page1Res.json();
    assert.equal(page1.commits.length, 2);
    assert.equal(page1.commits[0].message, "Clock skew commit");
    assert.equal(page1.commits[1].message, "Third commit");
    assert.equal(page1.pagination.total, 4);
    assert.equal(page1.pagination.totalPages, 2);
    assert.equal(page1.pagination.hasNextPage, true);
    assert.equal(page1.pagination.hasPrevPage, false);

    // 12. User activity endpoint
    const activityRes = await fetch(`${baseUrl}/user/${ownerId}/activity`);
    assert.equal(activityRes.status, 200);
    const activityData = await activityRes.json();
    assert.equal(activityData.totalCommits, 4);
    assert.ok(activityData.activity.some((row) => row.date === day1 && row.count === 2));
    assert.ok(activityData.activity.some((row) => row.date === day2 && row.count === 1));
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
