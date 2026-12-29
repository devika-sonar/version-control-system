const fs = require("fs").promises;
const path = require("path");
const { ListObjectsV2Command, PutObjectCommand } = require("@aws-sdk/client-s3");
const { getS3Config, formatAwsError } = require("../config/aws-config");
const {
  exists,
  readConfig,
  readHead,
  readCommit,
  listCommitIds,
  listFilesRecursive,
  toPosix,
} = require("../utils/vcs");

async function listRemoteKeys(s3, bucket, prefix) {
  const keys = new Set();
  let continuationToken;

  do {
    const response = await s3.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
        ContinuationToken: continuationToken,
      })
    );

    for (const object of response.Contents || []) {
      if (object.Key && !object.Key.endsWith("/")) {
        keys.add(object.Key);
      }
    }

    continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;
  } while (continuationToken);

  return keys;
}

async function fetchRemoteCommitHashes(apiUrl, repoId, token) {
  const remoteHashes = new Set();
  let page = 1;
  const limit = 100;
  let hasMore = true;

  const headers = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  while (hasMore) {
    const url = `${apiUrl.replace(/\/$/, "")}/repo/${repoId}/commits?page=${page}&limit=${limit}`;
    const res = await fetch(url, { headers });
    if (res.status === 401) {
      throw new Error("Authentication expired or invalid (401). Please run 'login' again.");
    }
    if (!res.ok) {
      throw new Error(`Failed to fetch remote commits (${res.status})`);
    }
    const data = await res.json();
    const commits = Array.isArray(data.commits) ? data.commits : [];
    for (const commit of commits) {
      if (commit.hash) {
        remoteHashes.add(commit.hash);
      }
    }
    hasMore = Boolean(data.pagination && data.pagination.hasNextPage);
    page += 1;
  }

  return remoteHashes;
}

async function orderCommitsParentFirst(repoPath, commitIds) {
  const commits = new Map();
  for (const id of commitIds) {
    const commit = await readCommit(repoPath, id);
    if (commit) {
      commits.set(id, commit);
    }
  }

  const ordered = [];
  const placed = new Set();
  let progress = true;

  // Repeatedly place commits whose parent is already placed (or is not stored locally).
  while (placed.size < commits.size && progress) {
    progress = false;
    const ready = [...commits.entries()]
      .filter(
        ([id, c]) => !placed.has(id) && (!c.parent || placed.has(c.parent) || !commits.has(c.parent))
      )
      .sort((a, b) => new Date(a[1].date) - new Date(b[1].date));

    for (const [id] of ready) {
      placed.add(id);
      ordered.push(id);
      progress = true;
    }
  }

  // Safety net: anything left over (should not happen) goes last.
  for (const id of commits.keys()) {
    if (!placed.has(id)) {
      ordered.push(id);
    }
  }
  return ordered;
}

async function syncCommitsToApi(repoPath, config) {
  const repoId = config.repoId || process.env.VCS_REPO_ID || "";
  const apiUrl = config.apiUrl || process.env.VCS_API_URL || "http://localhost:3000";
  const token = process.env.VCS_TOKEN || config.token || "";

  if (!repoId) {
    console.log("API sync skipped: no repoId configured in .apnaGit/config.json or VCS_REPO_ID.");
    return { synced: 0, skipped: 0, attempted: false };
  }

  if (!token) {
    console.log("API sync skipped: run 'login <email>' or set VCS_TOKEN to push commit metadata.");
    return { synced: 0, skipped: 0, attempted: false };
  }

  const remoteHashes = await fetchRemoteCommitHashes(apiUrl, repoId, token);
  // Parents must reach the API before their children (the server checks this).
  const commitIds = await orderCommitsParentFirst(repoPath, await listCommitIds(repoPath));

  let synced = 0;
  let skipped = 0;

  for (const commitId of commitIds) {
    if (remoteHashes.has(commitId)) {
      skipped += 1;
      continue;
    }

    const commit = await readCommit(repoPath, commitId);
    if (!commit) {
      continue;
    }

    const payload = {
      id: commit.id,
      parent: commit.parent || null,
      message: commit.message,
      author: commit.author,
      date: commit.date,
      fileCount: Array.isArray(commit.files) ? commit.files.length : 0,
      files: Array.isArray(commit.files) ? commit.files : [],
    };

    const res = await fetch(`${apiUrl.replace(/\/$/, "")}/repo/${repoId}/commits`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });

    if (res.status === 401) {
      throw new Error("Authentication expired or invalid (401). Please run 'login' again.");
    }

    if (res.status === 409) {
      skipped += 1;
      continue;
    }

    if (!res.ok) {
      const errorText = await res.text();
      throw new Error(`Failed to push commit ${commit.id.slice(0, 7)} to API (${res.status}): ${errorText}`);
    }

    synced += 1;
  }

  return { synced, skipped, attempted: true };
}

async function uploadToS3(s3, S3_BUCKET, repoPath) {
  const commitsPath = path.join(repoPath, "commits");
  const objectsPath = path.join(repoPath, "objects");

    // 1. Upload missing content-addressed object blobs
    const remoteObjectKeys = await listRemoteKeys(s3, S3_BUCKET, "objects/");
    const localObjectFiles = await listFilesRecursive(objectsPath);
    let uploadedObjects = 0;
    let skippedObjects = 0;

    for (const relPath of localObjectFiles) {
      const s3Key = `objects/${toPosix(relPath)}`;
      if (remoteObjectKeys.has(s3Key)) {
        skippedObjects += 1;
        continue;
      }

      const content = await fs.readFile(path.join(objectsPath, relPath));
      await s3.send(
        new PutObjectCommand({
          Bucket: S3_BUCKET,
          Key: s3Key,
          Body: content,
        })
      );
      uploadedObjects += 1;
    }

    // 2. Upload missing commit metadata
    const remoteCommitKeys = await listRemoteKeys(s3, S3_BUCKET, "commits/");
    const remoteCommitIds = new Set();
    for (const key of remoteCommitKeys) {
      const parts = key.split("/");
      if (parts.length >= 2 && parts[1]) {
        remoteCommitIds.add(parts[1]);
      }
    }

    const commitDirs = await listCommitIds(repoPath);
    let pushedCommits = 0;
    let skippedCommits = 0;

    for (const commitDir of commitDirs) {
      if (remoteCommitIds.has(commitDir)) {
        skippedCommits += 1;
        continue;
      }

      const commitPath = path.join(commitsPath, commitDir);
      const files = await listFilesRecursive(commitPath);

      for (const relPath of files) {
        const filePath = path.join(commitPath, relPath);
        const fileContent = await fs.readFile(filePath);
        const s3Key = `commits/${commitDir}/${toPosix(relPath)}`;

        await s3.send(
          new PutObjectCommand({
            Bucket: S3_BUCKET,
            Key: s3Key,
            Body: fileContent,
          })
        );
      }

      pushedCommits += 1;
    }

    const headId = await readHead(repoPath);
    if (headId) {
      await s3.send(
        new PutObjectCommand({
          Bucket: S3_BUCKET,
          Key: "HEAD",
          Body: Buffer.from(`${headId}\n`, "utf8"),
        })
      );
    }

  return { uploadedObjects, skippedObjects, pushedCommits, skippedCommits };
}

async function pushRepo(options = {}) {
  const repoPath = path.resolve(process.cwd(), ".apnaGit");

  try {
    if (!(await exists(repoPath))) {
      console.error("No repository found (.apnaGit missing). Run 'init' first.");
      process.exitCode = 1;
      return;
    }

    const config = await readConfig(repoPath);

    // S3 is optional: skip it with --api-only, or when no bucket/region is configured.
    let s3 = null;
    let S3_BUCKET = null;
    if (!options.apiOnly) {
      try {
        ({ s3, S3_BUCKET } = getS3Config());
      } catch (err) {
        if (/not configured/i.test(err.message || "")) {
          console.log("S3 not configured: skipping object upload.");
        } else {
          throw err;
        }
      }
    } else {
      console.log("--api-only: skipping S3 upload.");
    }

    let s3Result = null;
    if (s3) {
      s3Result = await uploadToS3(s3, S3_BUCKET, repoPath);
    }

    // 3. Send commit metadata to REST API if configured (skip with --no-api)
    let apiResult = { synced: 0, skipped: 0, attempted: false };
    if (options.api !== false) {
      apiResult = await syncCommitsToApi(repoPath, config);
    } else {
      console.log("--no-api: skipping API metadata sync.");
    }

    if (!s3Result && !apiResult.attempted) {
      console.error(
        "Nothing was pushed. Configure S3 (S3_BUCKET and AWS_REGION) and/or the API " +
          "(init with --repo <id>, then run 'login')."
      );
      process.exitCode = 1;
      return;
    }

    let summary = "Push complete:";
    if (s3Result) {
      summary +=
        ` ${s3Result.pushedCommits} commit(s) uploaded, ${s3Result.skippedCommits} already on S3; ` +
        `${s3Result.uploadedObjects} object(s) uploaded, ${s3Result.skippedObjects} reused.`;
    } else {
      summary += " S3 skipped.";
    }

    if (apiResult.attempted) {
      summary += ` API metadata: ${apiResult.synced} synced, ${apiResult.skipped} already existed.`;
    }

    console.log(summary);
  } catch (err) {
    console.error("Error pushing:", formatAwsError(err));
    process.exitCode = 1;
  }
}

module.exports = { pushRepo, syncCommitsToApi };
