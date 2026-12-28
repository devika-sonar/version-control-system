const fs = require("fs").promises;
const path = require("path");
const { ListObjectsV2Command, GetObjectCommand } = require("@aws-sdk/client-s3");
const awsConfig = require("../config/aws-config");
const { exists, readHead, safeJoin, sha256 } = require("../utils/vcs");

async function streamToBuffer(body) {
  if (Buffer.isBuffer(body)) {
    return body;
  }
  if (typeof body.transformToByteArray === "function") {
    return Buffer.from(await body.transformToByteArray());
  }
  const chunks = [];
  for await (const chunk of body) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function listAllObjects(s3, bucket, prefix) {
  const objects = [];
  let continuationToken;

  do {
    const data = await s3.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
        ContinuationToken: continuationToken,
      })
    );

    for (const object of data.Contents || []) {
      if (object.Key && !object.Key.endsWith("/")) {
        objects.push(object);
      }
    }

    continuationToken = data.IsTruncated ? data.NextContinuationToken : undefined;
  } while (continuationToken);

  return objects;
}

async function pullRepo() {
  const repoPath = path.resolve(process.cwd(), ".apnaGit");

  try {
    if (!(await exists(repoPath))) {
      console.error("No repository found (.apnaGit missing). Run 'init' first.");
      process.exitCode = 1;
      return;
    }

    const { s3, S3_BUCKET } = awsConfig.getS3Config();

    const commitObjects = await listAllObjects(s3, S3_BUCKET, "commits/");
    const blobObjects = await listAllObjects(s3, S3_BUCKET, "objects/");

    const downloadedCommitIds = new Set();
    for (const object of commitObjects) {
      const localPath = safeJoin(repoPath, object.Key);
      const parts = object.Key.split("/");
      if (parts.length >= 2 && parts[1]) {
        downloadedCommitIds.add(parts[1]);
      }

      await fs.mkdir(path.dirname(localPath), { recursive: true });

      const response = await s3.send(
        new GetObjectCommand({
          Bucket: S3_BUCKET,
          Key: object.Key,
        })
      );

      const fileBuffer = await streamToBuffer(response.Body);
      await fs.writeFile(localPath, fileBuffer);
    }

    let downloadedBlobs = 0;
    for (const object of blobObjects) {
      const localPath = safeJoin(repoPath, object.Key);
      if (await exists(localPath)) {
        continue;
      }

      const parts = object.Key.split("/");
      const expectedHash = parts[parts.length - 1];

      const response = await s3.send(
        new GetObjectCommand({
          Bucket: S3_BUCKET,
          Key: object.Key,
        })
      );

      const fileBuffer = await streamToBuffer(response.Body);
      const actualHash = sha256(fileBuffer);
      if (actualHash !== expectedHash) {
        throw new Error(
          `Corrupted object downloaded from S3 (${object.Key}): expected ${expectedHash}, got ${actualHash}`
        );
      }

      await fs.mkdir(path.dirname(localPath), { recursive: true });
      await fs.writeFile(localPath, fileBuffer);
      downloadedBlobs += 1;
    }

    // Update HEAD if local repo does not have one yet
    const localHead = await readHead(repoPath);
    if (!localHead) {
      try {
        const headResp = await s3.send(
          new GetObjectCommand({
            Bucket: S3_BUCKET,
            Key: "HEAD",
          })
        );
        const headBuffer = await streamToBuffer(headResp.Body);
        await fs.writeFile(path.join(repoPath, "HEAD"), headBuffer);
      } catch {
        // Remote HEAD is optional (e.g., older remotes)
      }
    }

    console.log(
      `Pull complete: ${downloadedCommitIds.size} commit(s) downloaded (${commitObjects.length} commit file(s), ${downloadedBlobs} new object(s)).`
    );
  } catch (err) {
    console.error("Unable to pull:", awsConfig.formatAwsError(err));
    process.exitCode = 1;
  }
}

module.exports = { pullRepo };
