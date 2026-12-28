const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const http = require("node:http");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET_KEY = "issues-visibility-test-secret";

const Repository = require("../models/repoModel");
const Issue = require("../models/issueModel");
const issueRouter = require("../routes/issue.router");

function createTestServer() {
  const app = express();
  app.use(express.json());
  app.use("/", issueRouter);
  const server = http.createServer(app);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({ server, baseUrl: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

test("issue endpoints enforce repository visibility for GET /issue/:id and issue creation", async () => {
  const ownerId = new mongoose.Types.ObjectId().toString();
  const otherId = new mongoose.Types.ObjectId().toString();
  const publicRepoId = new mongoose.Types.ObjectId().toString();
  const privateRepoId = new mongoose.Types.ObjectId().toString();
  const missingRepoId = new mongoose.Types.ObjectId().toString();
  const publicIssueId = new mongoose.Types.ObjectId().toString();
  const privateIssueId = new mongoose.Types.ObjectId().toString();
  const orphanIssueId = new mongoose.Types.ObjectId().toString();

  const ownerToken = jwt.sign({ id: ownerId }, process.env.JWT_SECRET_KEY, { expiresIn: "1h" });
  const otherToken = jwt.sign({ id: otherId }, process.env.JWT_SECRET_KEY, { expiresIn: "1h" });

  const repos = [
    {
      _id: publicRepoId,
      name: "public-repo",
      visibility: true,
      owner: new mongoose.Types.ObjectId(ownerId),
      issues: [],
    },
    {
      _id: privateRepoId,
      name: "private-repo",
      visibility: false,
      owner: new mongoose.Types.ObjectId(ownerId),
      issues: [],
    },
  ];

  const issues = [
    {
      _id: publicIssueId,
      title: "Public issue",
      description: "Visible to everyone",
      status: "open",
      repository: publicRepoId,
    },
    {
      _id: privateIssueId,
      title: "Private issue",
      description: "Visible only to owner",
      status: "open",
      repository: privateRepoId,
    },
    {
      _id: orphanIssueId,
      title: "Orphan issue",
      description: "Parent repo deleted",
      status: "open",
      repository: missingRepoId,
    },
  ];

  const origRepoFindById = Repository.findById;
  const origRepoFindByIdAndUpdate = Repository.findByIdAndUpdate;
  const origIssueFindById = Issue.findById;
  const origIssueSave = Issue.prototype.save;

  Repository.findById = async (id) => repos.find((r) => r._id === id.toString()) || null;
  Repository.findByIdAndUpdate = async () => null;
  Issue.findById = async (id) => issues.find((i) => i._id === id.toString()) || null;
  Issue.prototype.save = async function () {
    const saved = {
      _id: new mongoose.Types.ObjectId(),
      title: this.title,
      description: this.description,
      status: this.status || "open",
      repository: this.repository,
    };
    issues.push({ ...saved, _id: saved._id.toString(), repository: saved.repository.toString() });
    return saved;
  };

  const { server, baseUrl } = await createTestServer();

  try {
    // 1. Owner can read an issue in their private repo (200)
    const ownerPrivateGet = await fetch(`${baseUrl}/issue/${privateIssueId}`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(ownerPrivateGet.status, 200);
    assert.equal((await ownerPrivateGet.json()).title, "Private issue");

    // 2. Anonymous request and different logged-in user both get 404 for private repo issue
    const anonPrivateGet = await fetch(`${baseUrl}/issue/${privateIssueId}`);
    assert.equal(anonPrivateGet.status, 404);
    assert.deepEqual(await anonPrivateGet.json(), { error: "Issue not found!" });

    const otherPrivateGet = await fetch(`${baseUrl}/issue/${privateIssueId}`, {
      headers: { Authorization: `Bearer ${otherToken}` },
    });
    assert.equal(otherPrivateGet.status, 404);
    assert.deepEqual(await otherPrivateGet.json(), { error: "Issue not found!" });

    // 3. Issue whose parent repository no longer exists returns 404
    const orphanGet = await fetch(`${baseUrl}/issue/${orphanIssueId}`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(orphanGet.status, 404);
    assert.deepEqual(await orphanGet.json(), { error: "Issue not found!" });

    // 4. Anyone can read an issue in a public repo (200)
    for (const headers of [{}, { Authorization: `Bearer ${otherToken}` }, { Authorization: `Bearer ${ownerToken}` }]) {
      const publicGet = await fetch(`${baseUrl}/issue/${publicIssueId}`, { headers });
      assert.equal(publicGet.status, 200);
      assert.equal((await publicGet.json()).title, "Public issue");
    }

    // 5. Non-owner cannot create an issue on a private repo (404) on both routes
    const createPrivateByBody = await fetch(`${baseUrl}/issue/create`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${otherToken}`,
      },
      body: JSON.stringify({
        title: "Intrusion",
        description: "Should fail",
        repository: privateRepoId,
      }),
    });
    assert.equal(createPrivateByBody.status, 404);
    assert.deepEqual(await createPrivateByBody.json(), { error: "Repository not found!" });

    const createPrivateByParam = await fetch(`${baseUrl}/repo/${privateRepoId}/issues`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${otherToken}`,
      },
      body: JSON.stringify({
        title: "Intrusion",
        description: "Should fail",
      }),
    });
    assert.equal(createPrivateByParam.status, 404);
    assert.deepEqual(await createPrivateByParam.json(), { error: "Repository not found!" });

    // 6. Owner can create an issue on their private repo (201)
    const ownerCreatePrivate = await fetch(`${baseUrl}/repo/${privateRepoId}/issues`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        title: "Owner private issue",
        description: "Allowed",
      }),
    });
    assert.equal(ownerCreatePrivate.status, 201);

    // 7. Non-owner can create an issue on a public repo (201) on both routes
    const otherCreatePublicByBody = await fetch(`${baseUrl}/issue/create`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${otherToken}`,
      },
      body: JSON.stringify({
        title: "Community bug",
        description: "Found a bug",
        repository: publicRepoId,
      }),
    });
    assert.equal(otherCreatePublicByBody.status, 201);

    const otherCreatePublicByParam = await fetch(`${baseUrl}/repo/${publicRepoId}/issues`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${otherToken}`,
      },
      body: JSON.stringify({
        title: "Community feature request",
        description: "Would love this",
      }),
    });
    assert.equal(otherCreatePublicByParam.status, 201);
  } finally {
    Repository.findById = origRepoFindById;
    Repository.findByIdAndUpdate = origRepoFindByIdAndUpdate;
    Issue.findById = origIssueFindById;
    Issue.prototype.save = origIssueSave;
    server.close();
  }
});
