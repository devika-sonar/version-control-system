const fs = require("fs").promises;
const path = require("path");
const {
  exists,
  readHead,
  readCommit,
  readStagedDeletions,
  writeStagedDeletions,
  toPosix,
  safeJoin,
} = require("../utils/vcs");

async function rmRepo(inputPath) {
  const rootDir = process.cwd();
  const repoPath = path.resolve(rootDir, ".apnaGit");
  const stagingPath = path.join(repoPath, "staging");

  try {
    if (!(await exists(repoPath))) {
      console.error("No repository found (.apnaGit missing). Run 'init' first.");
      process.exitCode = 1;
      return;
    }

    if (!inputPath) {
      console.error("Please specify a file to remove.");
      process.exitCode = 1;
      return;
    }

    let resolvedTarget;
    try {
      resolvedTarget = safeJoin(rootDir, inputPath);
    } catch (err) {
      console.error(err.message);
      process.exitCode = 1;
      return;
    }
    const relativeTarget = path.relative(rootDir, resolvedTarget);

    const posixName = toPosix(relativeTarget);
    const stagedFilePath = path.join(stagingPath, relativeTarget);
    const isStaged = await exists(stagedFilePath);

    const headId = await readHead(repoPath);
    const headCommit = headId ? await readCommit(repoPath, headId) : null;
    const isTracked = Boolean(
      headCommit &&
        Array.isArray(headCommit.files) &&
        headCommit.files.some((file) => file.name === posixName)
    );

    if (!isTracked && !isStaged) {
      console.error(`File is not tracked or staged: ${posixName}`);
      process.exitCode = 1;
      return;
    }

    if (isStaged) {
      await fs.rm(stagedFilePath, { force: true });
    }

    if (await exists(resolvedTarget)) {
      await fs.rm(resolvedTarget, { force: true });
    }

    if (isTracked) {
      const deletions = await readStagedDeletions(repoPath);
      if (!deletions.includes(posixName)) {
        deletions.push(posixName);
        await writeStagedDeletions(repoPath, deletions);
      }
    }

    console.log(`Removed and staged deletion for ${posixName}.`);
  } catch (err) {
    console.error("Error removing file:", err.message);
    process.exitCode = 1;
  }
}

module.exports = { rmRepo };
