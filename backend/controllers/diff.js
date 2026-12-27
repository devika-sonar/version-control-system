const fs = require("fs").promises;
const path = require("path");
const {
  exists,
  readHead,
  readCommit,
  readObject,
  computeLineDiff,
  toPosix,
} = require("../utils/vcs");

async function getFileDiff(fileName, cwd = process.cwd()) {
  const repoPath = path.resolve(cwd, ".apnaGit");
  if (!(await exists(repoPath))) {
    throw new Error("No repository found (.apnaGit missing). Run 'init' first.");
  }

  if (!fileName) {
    throw new Error("Please specify a file name to diff.");
  }

  const normalizedName = toPosix(path.normalize(fileName)).replace(/^\.\//, "");
  const workPath = path.resolve(cwd, normalizedName);

  const headId = await readHead(repoPath);
  const headCommit = headId ? await readCommit(repoPath, headId) : null;
  const committedEntry =
    headCommit && Array.isArray(headCommit.files)
      ? headCommit.files.find((f) => f.name === normalizedName)
      : null;

  const hasWorkFile = await exists(workPath);

  if (!committedEntry && !hasWorkFile) {
    throw new Error(`File not found in working directory or last commit: ${normalizedName}`);
  }

  const oldText = committedEntry
    ? (await readObject(repoPath, committedEntry.hash)).toString("utf8")
    : "";
  const newText = hasWorkFile ? await fs.readFile(workPath, "utf8") : "";

  const ops = computeLineDiff(oldText, newText);
  return { fileName: normalizedName, commitId: headId, ops };
}

async function diffRepo(fileName) {
  try {
    const result = await getFileDiff(fileName);
    const hasChanges = result.ops.some((op) => op.type !== "equal");

    console.log(`--- a/${result.fileName}`);
    console.log(`+++ b/${result.fileName}`);

    if (!hasChanges) {
      console.log("(no differences)");
      return result;
    }

    for (const op of result.ops) {
      if (op.type === "add") {
        console.log(`+${op.text}`);
      } else if (op.type === "remove") {
        console.log(`-${op.text}`);
      } else {
        console.log(` ${op.text}`);
      }
    }

    return result;
  } catch (err) {
    console.error("Unable to compute diff:", err.message);
    process.exitCode = 1;
    return null;
  }
}

module.exports = { diffRepo, getFileDiff };
