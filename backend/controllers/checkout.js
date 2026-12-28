const fs = require("fs").promises;
const path = require("path");
const {
  exists,
  resolveCommitPrefix,
  readHead,
  writeHead,
  readCommit,
  readObject,
  safeJoin,
} = require("../utils/vcs");

async function checkoutRepo(commitID, options = {}) {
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
      console.error("Please provide a commit ID (or short hash prefix) to checkout.");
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

    const targetCommit = await readCommit(repoPath, resolvedId);
    if (!targetCommit) {
      console.error(`Commit metadata missing for ${resolvedId}`);
      process.exitCode = 1;
      return;
    }

    const headId = await readHead(repoPath);
    const headCommit = headId ? await readCommit(repoPath, headId) : null;

    const filesToWrite = Array.isArray(targetCommit.files) ? targetCommit.files : [];
    const targetNames = new Set(filesToWrite.map((file) => file.name));

    const headFiles = headCommit && Array.isArray(headCommit.files) ? headCommit.files : [];
    const filesToDelete = headFiles
      .map((file) => file.name)
      .filter((name) => !targetNames.has(name));

    // Validate all destination paths up front before touching the working tree
    const writeTargets = filesToWrite.map((file) => ({
      file,
      destPath: safeJoin(rootDir, file.name),
    }));
    const deleteTargets = filesToDelete.map((name) => ({
      name,
      destPath: safeJoin(rootDir, name),
    }));

    console.log(`Checkout plan for commit ${resolvedId.slice(0, 7)} (${resolvedId}):`);
    console.log("Files to be written/overwritten:");
    if (writeTargets.length === 0) {
      console.log("  (none)");
    } else {
      for (const { file } of writeTargets) {
        console.log(`  - ${file.name}`);
      }
    }

    console.log("Tracked files to be deleted:");
    if (deleteTargets.length === 0) {
      console.log("  (none)");
    } else {
      for (const { name } of deleteTargets) {
        console.log(`  - ${name}`);
      }
    }

    if (!force) {
      console.error(
        "Checkout aborted: working directory and HEAD were not modified. Re-run with --force to confirm."
      );
      process.exitCode = 1;
      return;
    }

    // Verify and read all objects before modifying the working tree
    const verifiedWrites = [];
    for (const { file, destPath } of writeTargets) {
      const content = await readObject(repoPath, file.hash);
      verifiedWrites.push({ destPath, content });
    }

    for (const { destPath, content } of verifiedWrites) {
      await fs.mkdir(path.dirname(destPath), { recursive: true });
      await fs.writeFile(destPath, content);
    }

    for (const { destPath } of deleteTargets) {
      await fs.rm(destPath, { force: true });
    }

    await writeHead(repoPath, resolvedId);

    console.log(
      `Checked out commit ${resolvedId.slice(0, 7)} (${writeTargets.length} written, ${deleteTargets.length} deleted). HEAD updated.`
    );
  } catch (err) {
    console.error("Unable to checkout:", err.message);
    process.exitCode = 1;
  }
}

module.exports = { checkoutRepo };
