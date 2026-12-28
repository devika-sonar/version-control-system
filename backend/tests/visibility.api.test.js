const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const http = require("node:http");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET_KEY = "visibility-test-secret";

const Repository = require("../models/repoModel");
const Issue = require("../models/issueModel");
const Commit = require("../models/commitModel");
const repoRouter = require("../routes/repo.router");
const issueRouter = require("../routes/issue.router");
const commitRouter = require("../routes/commit.router");

function createTestServer() {
  const app = express();
  app.use(express.json());
  app.use("/", repoRouter);
  app.use("/", issueRouter);
  app.use("/", commitRouter);
  const server = http.createServer(app);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({ server, baseUrl: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

test("repository visibility hides private repos from non-owners and returns 404 on direct lookups", async () => {
  const ownerId = new mongoose.Types.ObjectId().toString();
  const otherId = new mongoose.Types.ObjectId().toString();
  const publicRepoId = new mongoose.Types.ObjectId().toString();
  const privateRepoId = new mongoose.Types.ObjectId().toString();

  const ownerToken = jwt.sign({ id: ownerId }, process.env.JWT_SECRET_KEY, { expiresIn: "1h" });
  const otherToken = jwt.sign({ id: otherId }, process.env.JWT_SECRET_KEY, { expiresIn: "1h" });

  const repos = [
    {
      _id: publicRepoId,
      name: "public-repo",
      visibility: true,
      owner: { _id: ownerId, username: "owner" },
      issues: [],
    },
    {
      _id: privateRepoId,
      name: "private-repo",
      visibility: false,
      owner: { _id: ownerId, username: "owner" },
      issues: [],
    },
  ];

  const origRepoFind = Repository.find;
  const origRepoFindOne = Repository.findOne;
  const origRepoFindById = Repository.findById;
  const origIssueFind = Issue.find;
  const origCommitFind = Commit.find;
  const origCommitCount = Commit.countDocuments;

  const matchesVisibility = (repo, query) => {
    if (query.owner && repo.owner._id.toString() !== query.owner.toString()) return false;
    if (query.$or) {
      return query.$or.some((clause) => matchesVisibility(repo, clause));
    }
    if (query.visibility && query.visibility.$ne === false && repo.visibility === false) {
      return false;
    }
    return true;
  };

  Repository.find = (query) => {
    const filtered = repos.filter((r) => matchesVisibility(r, query));
    return {
      populate: () => ({
        populate: async () => filtered,
      }),
    };
  };

  Repository.findOne = (query) => {
    const found = repos.find((r) => {
      if (query._id) return r._id === query._id.toString();
      if (query.name) return r.name === query.name;
      return false;
    });
    return {
      populate: () => ({
        populate: async () => found || null,
      }),
    };
  };

  Repository.findById = async (id) => {
    const found = repos.find((r) => r._id === id.toString());
    if (!found) return null;
    return { ...found, owner: new mongoose.Types.ObjectId(found.owner._id) };
  };

  Issue.find = async () => [{ _id: "i1", title: "Secret issue" }];
  Commit.find = () => ({
    sort: () => ({
      skip: () => ({
        limit: () => ({
          populate: async () => [{ _id: "c1", message: "Secret commit" }],
        }),
      }),
    }),
  });
  Commit.countDocuments = async () => 1;

  const { server, baseUrl } = await createTestServer();

  try {
    // 1. GET /repo/all: anon & non-owner see only public; owner sees both
    const anonAll = await (await fetch(`${baseUrl}/repo/all`)).json();
    assert.deepEqual(anonAll.map((r) => r.name), ["public-repo"]);

    const otherAll = await (
      await fetch(`${baseUrl}/repo/all`, { headers: { Authorization: `Bearer ${otherToken}` } })
    ).json();
    assert.deepEqual(otherAll.map((r) => r.name), ["public-repo"]);

    const ownerAll = await (
      await fetch(`${baseUrl}/repo/all`, { headers: { Authorization: `Bearer ${ownerToken}` } })
    ).json();
    assert.deepEqual(ownerAll.map((r) => r.name), ["public-repo", "private-repo"]);

    // 2. Invalid Bearer token in optionalAuth does not fail; treated as anonymous
    const badTokenAll = await fetch(`${baseUrl}/repo/all`, {
      headers: { Authorization: "Bearer invalid.token.value" },
    });
    assert.equal(badTokenAll.status, 200);
    assert.deepEqual((await badTokenAll.json()).map((r) => r.name), ["public-repo"]);

    // 3. GET /repo/user/:userID
    const anonUserRepos = await (await fetch(`${baseUrl}/repo/user/${ownerId}`)).json();
    assert.deepEqual(anonUserRepos.repositories.map((r) => r.name), ["public-repo"]);

    const ownerUserRepos = await (
      await fetch(`${baseUrl}/repo/user/${ownerId}`, {
        headers: { Authorization: `Bearer ${ownerToken}` },
      })
    ).json();
    assert.deepEqual(ownerUserRepos.repositories.map((r) => r.name), ["public-repo", "private-repo"]);

    // 4. Direct lookups on private repo return 404 for anon & non-owner, 200 for owner
    for (const url of [
      `${baseUrl}/repo/${privateRepoId}`,
      `${baseUrl}/repo/name/private-repo`,
      `${baseUrl}/repo/${privateRepoId}/commits`,
      `${baseUrl}/repo/${privateRepoId}/issues`,
    ]) {
      assert.equal((await fetch(url)).status, 404, `anon should get 404 for ${url}`);
      assert.equal(
        (await fetch(url, { headers: { Authorization: `Bearer ${otherToken}` } })).status,
        404,
        `non-owner should get 404 for ${url}`
      );
      assert.equal(
        (await fetch(url, { headers: { Authorization: `Bearer ${ownerToken}` } })).status,
        200,
        `owner should get 200 for ${url}`
      );
    }

    // 5. Direct lookups on public repo return 200 for anon
    for (const url of [
      `${baseUrl}/repo/${publicRepoId}`,
      `${baseUrl}/repo/name/public-repo`,
      `${baseUrl}/repo/${publicRepoId}/commits`,
      `${baseUrl}/repo/${publicRepoId}/issues`,
    ]) {
      assert.equal((await fetch(url)).status, 200, `anon should get 200 for ${url}`);
    }
  } finally {
    Repository.find = origRepoFind;
    Repository.findOne = origRepoFindOne;
    Repository.findById = origRepoFindById;
    Issue.find = origIssueFind;
    Commit.find = origCommitFind;
    Commit.countDocuments = origCommitCount;
    server.close();
  }
});
