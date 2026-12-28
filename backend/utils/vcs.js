const fs = require("fs").promises;
const os = require("os");
const path = require("path");
const { sha256, computeCommitId } = require("./commitHash");

const IGNORED_DIRS = new Set([".apnaGit", "node_modules"]);

function toPosix(relPath) {
  return relPath.split(path.sep).join("/");
}

function safeJoin(root, relPath, options = {}) {
  const allowRoot = Boolean(options.allowRoot);

  if (typeof relPath !== "string" || relPath.trim() === "") {
    throw new Error(`Unsafe path rejected: path must be a non-empty string.`);
  }

  const raw = relPath.trim();

  // Reject absolute POSIX, UNC/backslash, or Windows drive-letter paths
  if (
    path.isAbsolute(raw) ||
    raw.startsWith("/") ||
    raw.startsWith("\\") ||
    /^[a-zA-Z]:/.test(raw)
  ) {
    throw new Error(`Unsafe path rejected (absolute path): ${relPath}`);
  }

  // Reject any '..' segment regardless of separator
  const segments = raw.split(/[\\/]+/).filter(Boolean);
  if (segments.some((seg) => seg === "..")) {
    throw new Error(`Unsafe path rejected (path traversal): ${relPath}`);
  }

  const resolvedRoot = path.resolve(root);
  const resolvedTarget = path.resolve(resolvedRoot, ...segments);

  if (resolvedTarget === resolvedRoot) {
    if (allowRoot) {
      return resolvedTarget;
    }
    throw new Error(`Unsafe path rejected (resolves to root): ${relPath}`);
  }

  if (!resolvedTarget.startsWith(resolvedRoot + path.sep)) {
    throw new Error(`Unsafe path rejected (escapes root): ${relPath}`);
  }

  return resolvedTarget;
}

async function exists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function readConfig(repoPath) {
  const configPath = path.join(repoPath, "config.json");
  if (!(await exists(configPath))) {
    return {};
  }
  const raw = await fs.readFile(configPath, "utf8");
  return JSON.parse(raw);
}

function getDefaultAuthor(config = {}) {
  if (config.author && config.author.trim()) {
    return config.author.trim();
  }
  if (process.env.VCS_AUTHOR && process.env.VCS_AUTHOR.trim()) {
    return process.env.VCS_AUTHOR.trim();
  }
  try {
    return os.userInfo().username || "unknown";
  } catch {
    return "unknown";
  }
}

async function readHead(repoPath) {
  const headPath = path.join(repoPath, "HEAD");
  if (!(await exists(headPath))) {
    return null;
  }
  const value = (await fs.readFile(headPath, "utf8")).trim();
  return value || null;
}

async function writeHead(repoPath, commitId) {
  const headPath = path.join(repoPath, "HEAD");
  await fs.writeFile(headPath, `${commitId}\n`, "utf8");
}

async function readCommit(repoPath, commitId) {
  const commitFile = path.join(repoPath, "commits", commitId, "commit.json");
  if (!(await exists(commitFile))) {
    return null;
  }
  const raw = await fs.readFile(commitFile, "utf8");
  return JSON.parse(raw);
}

async function listCommitIds(repoPath) {
  const commitsPath = path.join(repoPath, "commits");
  if (!(await exists(commitsPath))) {
    return [];
  }
  const entries = await fs.readdir(commitsPath, { withFileTypes: true });
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
}

async function resolveCommitPrefix(repoPath, prefix) {
  if (!prefix || typeof prefix !== "string") {
    throw new Error("Please provide a commit ID or prefix.");
  }

  const normalized = prefix.trim().toLowerCase();
  const commitIds = await listCommitIds(repoPath);

  if (commitIds.includes(normalized)) {
    return normalized;
  }

  const matches = commitIds.filter((id) => id.toLowerCase().startsWith(normalized));

  if (matches.length === 0) {
    throw new Error(`Unknown commit ID: ${prefix}`);
  }

  if (matches.length > 1) {
    const preview = matches.map((id) => id.slice(0, 12)).join(", ");
    throw new Error(
      `Ambiguous commit prefix '${prefix}' matches ${matches.length} commits: ${preview}`
    );
  }

  return matches[0];
}

async function storeObject(repoPath, contentBuffer) {
  const objectsPath = path.join(repoPath, "objects");
  await fs.mkdir(objectsPath, { recursive: true });

  const hash = sha256(contentBuffer);
  const objectPath = path.join(objectsPath, hash);

  if (await exists(objectPath)) {
    return { hash, reused: true };
  }

  await fs.writeFile(objectPath, contentBuffer);
  return { hash, reused: false };
}

async function readObject(repoPath, hash) {
  const objectPath = safeJoin(path.join(repoPath, "objects"), hash);
  if (!(await exists(objectPath))) {
    throw new Error(`Missing object blob: ${hash}`);
  }
  const content = await fs.readFile(objectPath);
  const actualHash = sha256(content);
  if (actualHash !== hash) {
    throw new Error(`Corrupted object: expected ${hash}, got ${actualHash}`);
  }
  return content;
}

async function listFilesRecursive(dirPath, baseDir = dirPath, options = {}) {
  const ignoreSet = options.ignoreDirs || new Set();
  if (!(await exists(dirPath))) {
    return [];
  }

  const entries = await fs.readdir(dirPath, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    if (ignoreSet.has(entry.name)) {
      continue;
    }

    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      const nested = await listFilesRecursive(fullPath, baseDir, options);
      files.push(...nested);
    } else if (entry.isFile()) {
      files.push(path.relative(baseDir, fullPath));
    }
  }

  return files;
}

async function clearDirectory(dirPath) {
  if (!(await exists(dirPath))) {
    return;
  }
  const entries = await fs.readdir(dirPath);
  for (const entry of entries) {
    await fs.rm(path.join(dirPath, entry), { recursive: true, force: true });
  }
}

function splitLines(text) {
  if (text === "") return [];
  const normalized = text.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines;
}

/**
 * Pure-JS LCS line-by-line diff (no external dependencies).
 * Returns an array of { type: "equal" | "add" | "remove", text: string }.
 */
function computeLineDiff(oldText, newText) {
  const oldLines = splitLines(oldText);
  const newLines = splitLines(newText);
  const m = oldLines.length;
  const n = newLines.length;

  // Build DP table bottom-up
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (oldLines[i] === newLines[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const ops = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (oldLines[i] === newLines[j]) {
      ops.push({ type: "equal", text: oldLines[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: "remove", text: oldLines[i] });
      i++;
    } else {
      ops.push({ type: "add", text: newLines[j] });
      j++;
    }
  }

  while (i < m) {
    ops.push({ type: "remove", text: oldLines[i] });
    i++;
  }
  while (j < n) {
    ops.push({ type: "add", text: newLines[j] });
    j++;
  }

  return ops;
}

async function readStagedDeletions(repoPath) {
  const deletedPath = path.join(repoPath, "deleted.json");
  if (!(await exists(deletedPath))) {
    return [];
  }
  try {
    const raw = await fs.readFile(deletedPath, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeStagedDeletions(repoPath, deletions) {
  const deletedPath = path.join(repoPath, "deleted.json");
  const uniqueSorted = Array.from(new Set(deletions)).sort();
  if (uniqueSorted.length === 0) {
    await fs.rm(deletedPath, { force: true });
    return;
  }
  await fs.writeFile(deletedPath, JSON.stringify(uniqueSorted, null, 2), "utf8");
}

module.exports = {
  IGNORED_DIRS,
  toPosix,
  safeJoin,
  sha256,
  computeCommitId,
  exists,
  readConfig,
  getDefaultAuthor,
  readHead,
  writeHead,
  readCommit,
  listCommitIds,
  resolveCommitPrefix,
  storeObject,
  readObject,
  listFilesRecursive,
  clearDirectory,
  computeLineDiff,
  readStagedDeletions,
  writeStagedDeletions,
};
