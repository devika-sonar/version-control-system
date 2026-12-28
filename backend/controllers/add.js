const fs = require("fs").promises;
const path = require("path");
const {
  readStagedDeletions,
  writeStagedDeletions,
  toPosix,
} = require("../utils/vcs");

const IGNORED_DIRS = new Set([".apnaGit", "node_modules"]);

async function exists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

function shouldSkip(relPath) {
  const parts = relPath.split(path.sep);
  return parts.some((part) => IGNORED_DIRS.has(part));
}

async function collectFiles(targetPath, rootDir) {
  const stat = await fs.stat(targetPath);
  const relPath = path.relative(rootDir, targetPath);

  if (relPath && shouldSkip(relPath)) {
    return [];
  }

  if (stat.isFile()) {
    return [targetPath];
  }

  if (stat.isDirectory()) {
    const entries = await fs.readdir(targetPath, { withFileTypes: true });
    const files = [];

    for (const entry of entries) {
      if (IGNORED_DIRS.has(entry.name)) {
        continue;
      }
      const entryPath = path.join(targetPath, entry.name);
      const nested = await collectFiles(entryPath, rootDir);
      files.push(...nested);
    }
    return files;
  }

  return [];
}

async function addRepo(inputPath) {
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
      console.error("Please specify a file, folder, or '.' to add.");
      process.exitCode = 1;
      return;
    }

    const resolvedTarget = path.resolve(rootDir, inputPath);
    if (!(await exists(resolvedTarget))) {
      console.error(`Path not found: ${inputPath}`);
      process.exitCode = 1;
      return;
    }

    const relativeTarget = path.relative(rootDir, resolvedTarget);
    if (relativeTarget.startsWith("..") || path.isAbsolute(relativeTarget)) {
      console.error("Cannot add files outside the repository root.");
      process.exitCode = 1;
      return;
    }

    await fs.mkdir(stagingPath, { recursive: true });
    const files = await collectFiles(resolvedTarget, rootDir);

    if (files.length === 0) {
      console.log("No files to add.");
      return;
    }

    const deletions = await readStagedDeletions(repoPath);
    let deletionsChanged = false;
    const deletionSet = new Set(deletions);

    for (const file of files) {
      const relPath = path.relative(rootDir, file);
      const destPath = path.join(stagingPath, relPath);
      await fs.mkdir(path.dirname(destPath), { recursive: true });
      await fs.copyFile(file, destPath);

      const posixName = toPosix(relPath);
      if (deletionSet.has(posixName)) {
        deletionSet.delete(posixName);
        deletionsChanged = true;
      }
    }

    if (deletionsChanged) {
      await writeStagedDeletions(repoPath, Array.from(deletionSet));
    }

    console.log(`Added ${files.length} file(s) to the staging area!`);
  } catch (err) {
    console.error("Error adding file(s):", err.message);
    process.exitCode = 1;
  }
}

module.exports = { addRepo };
