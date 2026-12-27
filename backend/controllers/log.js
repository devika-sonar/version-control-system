const path = require("path");
const { exists, readHead, readCommit } = require("../utils/vcs");

async function getCommitHistory(cwd = process.cwd()) {
  const repoPath = path.resolve(cwd, ".apnaGit");
  if (!(await exists(repoPath))) {
    throw new Error("No repository found (.apnaGit missing). Run 'init' first.");
  }

  const history = [];
  const visited = new Set();
  let currentId = await readHead(repoPath);

  while (currentId && !visited.has(currentId)) {
    visited.add(currentId);
    const commit = await readCommit(repoPath, currentId);
    if (!commit) {
      break;
    }
    history.push(commit);
    currentId = commit.parent || null;
  }

  return history;
}

async function logRepo() {
  try {
    const history = await getCommitHistory();
    if (history.length === 0) {
      console.log("No commits yet.");
      return history;
    }

    for (const commit of history) {
      const shortHash = commit.id.slice(0, 7);
      const author = commit.author || "unknown";
      console.log(`commit ${shortHash} (${commit.id})`);
      console.log(`Author: ${author}`);
      console.log(`Date:   ${commit.date}`);
      console.log(`\n    ${commit.message}\n`);
    }

    return history;
  } catch (err) {
    console.error("Unable to read log:", err.message);
    process.exitCode = 1;
    return [];
  }
}

module.exports = { logRepo, getCommitHistory };
