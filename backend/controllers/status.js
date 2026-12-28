const fs = require("fs").promises;
const path = require("path");
const {
  IGNORED_DIRS,
  exists,
  readHead,
  readCommit,
  readStagedDeletions,
  listFilesRecursive,
  sha256,
  toPosix,
} = require("../utils/vcs");

async function getRepoStatus(cwd = process.cwd()) {
  const repoPath = path.resolve(cwd, ".apnaGit");
  if (!(await exists(repoPath))) {
    throw new Error("No repository found (.apnaGit missing). Run 'init' first.");
  }

  const stagingPath = path.join(repoPath, "staging");
  const headId = await readHead(repoPath);
  const headCommit = headId ? await readCommit(repoPath, headId) : null;

  const headFiles = new Map();
  if (headCommit && Array.isArray(headCommit.files)) {
    for (const file of headCommit.files) {
      headFiles.set(file.name, file.hash);
    }
  }

  const stagedRelPaths = await listFilesRecursive(stagingPath);
  const stagedFiles = new Map();
  for (const relPath of stagedRelPaths) {
    const content = await fs.readFile(path.join(stagingPath, relPath));
    stagedFiles.set(toPosix(relPath), sha256(content));
  }

  const workingRelPaths = await listFilesRecursive(cwd, cwd, { ignoreDirs: IGNORED_DIRS });
  const workingFiles = new Map();
  for (const relPath of workingRelPaths) {
    const content = await fs.readFile(path.join(cwd, relPath));
    workingFiles.set(toPosix(relPath), sha256(content));
  }

  const stagedDeletions = await readStagedDeletions(repoPath);
  const staged = [];
  const modified = [];
  const deleted = [];
  const newFiles = [];

  for (const name of Array.from(stagedFiles.keys()).sort()) {
    staged.push(name);
  }

  for (const name of Array.from(headFiles.keys()).sort()) {
    if (!workingFiles.has(name)) {
      deleted.push(name);
    }
  }

  for (const [name, workHash] of Array.from(workingFiles.entries()).sort(([a], [b]) =>
    a.localeCompare(b)
  )) {
    const hasStaged = stagedFiles.has(name);
    const hasHead = headFiles.has(name);

    if (hasStaged) {
      if (workHash !== stagedFiles.get(name)) {
        modified.push(name);
      }
      continue;
    }

    if (hasHead) {
      if (workHash !== headFiles.get(name)) {
        modified.push(name);
      }
    } else {
      newFiles.push(name);
    }
  }

  return { staged, stagedDeletions, modified, deleted, new: newFiles };
}

async function statusRepo() {
  try {
    const status = await getRepoStatus();

    console.log("Staged files:");
    if (status.staged.length === 0 && status.stagedDeletions.length === 0) {
      console.log("  (none)");
    } else {
      for (const file of status.staged) {
        console.log(`  staged:   ${file}`);
      }
      for (const file of status.stagedDeletions) {
        console.log(`  deleted (staged): ${file}`);
      }
    }

    console.log("\nModified files:");
    if (status.modified.length === 0) {
      console.log("  (none)");
    } else {
      for (const file of status.modified) {
        console.log(`  modified: ${file}`);
      }
    }

    console.log("\nDeleted files:");
    if (status.deleted.length === 0) {
      console.log("  (none)");
    } else {
      for (const file of status.deleted) {
        console.log(`  deleted:  ${file}`);
      }
    }

    console.log("\nNew (untracked) files:");
    if (status.new.length === 0) {
      console.log("  (none)");
    } else {
      for (const file of status.new) {
        console.log(`  new:      ${file}`);
      }
    }

    return status;
  } catch (err) {
    console.error("Unable to get status:", err.message);
    process.exitCode = 1;
    return null;
  }
}

module.exports = { statusRepo, getRepoStatus };
