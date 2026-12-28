const fs = require("fs").promises;
const path = require("path");
const {
  exists,
  readConfig,
  getDefaultAuthor,
  readHead,
  writeHead,
  readCommit,
  readStagedDeletions,
  writeStagedDeletions,
  computeCommitId,
  storeObject,
  listFilesRecursive,
  clearDirectory,
  toPosix,
} = require("../utils/vcs");

async function commitRepo(message, options = {}) {
  const repoPath = path.resolve(process.cwd(), ".apnaGit");
  const stagedPath = path.join(repoPath, "staging");
  const commitsPath = path.join(repoPath, "commits");

  try {
    if (!(await exists(repoPath))) {
      console.error("No repository found (.apnaGit missing). Run 'init' first.");
      process.exitCode = 1;
      return null;
    }

    if (!message || !message.trim()) {
      console.error("Commit message is required.");
      process.exitCode = 1;
      return null;
    }

    const stagedFiles = await listFilesRecursive(stagedPath);
    const stagedDeletions = await readStagedDeletions(repoPath);

    if (stagedFiles.length === 0 && stagedDeletions.length === 0) {
      console.error("Staging area is empty. Nothing to commit.");
      process.exitCode = 1;
      return null;
    }

    const config = await readConfig(repoPath);
    const author = options.author || getDefaultAuthor(config);
    const parent = await readHead(repoPath);
    const parentCommit = parent ? await readCommit(repoPath, parent) : null;

    // Start from parent's tracked files so unchanged files keep their existing hash & blob
    const fileMap = new Map();
    if (parentCommit && Array.isArray(parentCommit.files)) {
      for (const file of parentCommit.files) {
        if (file && typeof file === "object" && file.name && file.hash) {
          fileMap.set(file.name, file.hash);
        }
      }
    }

    for (const deletedFile of stagedDeletions) {
      fileMap.delete(deletedFile);
    }

    let newObjectsCount = 0;
    let reusedObjectsCount = 0;

    for (const relPath of stagedFiles) {
      const srcPath = path.join(stagedPath, relPath);
      const content = await fs.readFile(srcPath);
      const posixName = toPosix(relPath);
      const { hash, reused } = await storeObject(repoPath, content);

      if (reused) {
        reusedObjectsCount += 1;
      } else {
        newObjectsCount += 1;
      }

      fileMap.set(posixName, hash);
    }

    const files = Array.from(fileMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, hash]) => ({ name, hash }));

    const date = options.date || new Date().toISOString();
    const commitID = computeCommitId({
      files,
      message: message.trim(),
      parent,
      date,
    });

    const commitDir = path.join(commitsPath, commitID);
    await fs.mkdir(commitDir, { recursive: true });

    const commitMetadata = {
      id: commitID,
      parent: parent || null,
      message: message.trim(),
      author,
      date,
      files,
    };

    await fs.writeFile(
      path.join(commitDir, "commit.json"),
      JSON.stringify(commitMetadata, null, 2)
    );

    await writeHead(repoPath, commitID);
    await clearDirectory(stagedPath);
    await writeStagedDeletions(repoPath, []);

    console.log(
      `Commit ${commitID.slice(0, 7)} created (${commitID}) - ${message.trim()} ` +
        `[${files.length} file(s), ${newObjectsCount} new object(s), ${reusedObjectsCount} reused` +
        `${stagedDeletions.length > 0 ? `, ${stagedDeletions.length} deleted` : ""}]`
    );

    return commitMetadata;
  } catch (err) {
    console.error("Error committing files:", err.message);
    process.exitCode = 1;
    return null;
  }
}

module.exports = { commitRepo };
