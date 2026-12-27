const fs = require("fs").promises;
const path = require("path");
const {
  exists,
  resolveCommitPrefix,
  readCommit,
  readObject,
} = require("../utils/vcs");

async function revertRepo(commitID, options = {}) {
  const force = Boolean(options.force);
  const rootDir = process.cwd();
  const repoPath = path.resolve(rootDir, ".apnaGit");

  try {
    if (!(await exists(repoPath))) {
      console.error("No repository found (.apnaGit missing). Run 'init' first.");
      process.exitCode = 1;
      return;
    }

    if (!commitID) {
      console.error("Please provide a commit ID (or short hash prefix) to revert to.");
      process.exitCode = 1;
      return;
    }

    let resolvedId;
    try {
      resolvedId = await resolveCommitPrefix(repoPath, commitID);
    } catch (err) {
      console.error(err.message);
      process.exitCode = 1;
      return;
    }

    const commit = await readCommit(repoPath, resolvedId);
    if (!commit) {
      console.error(`Commit metadata missing for ${resolvedId}`);
      process.exitCode = 1;
      return;
    }

    const files = Array.isArray(commit.files) ? commit.files : [];
    if (files.length === 0) {
      console.log(`Commit ${resolvedId.slice(0, 7)} contains no files to restore.`);
      return;
    }

    console.log(`Files to be written/overwritten from commit ${resolvedId.slice(0, 7)} (${resolvedId}):`);
    for (const file of files) {
      console.log(`  - ${file.name}`);
    }

    if (!force) {
      console.error(
        "Revert aborted: working directory was not modified. Re-run with --force to confirm overwriting these files."
      );
      process.exitCode = 1;
      return;
    }

    for (const file of files) {
      const destPath = path.join(rootDir, ...file.name.split("/"));
      const content = await readObject(repoPath, file.hash);
      await fs.mkdir(path.dirname(destPath), { recursive: true });
      await fs.writeFile(destPath, content);
    }

    console.log(`Commit ${resolvedId.slice(0, 7)} reverted successfully (${files.length} file(s))!`);
  } catch (err) {
    console.error("Unable to revert:", err.message);
    process.exitCode = 1;
  }
}

module.exports = { revertRepo };
