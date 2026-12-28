const crypto = require("crypto");

function sha256(data) {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function computeCommitId({ files = [], message, parent = null, date }) {
  const hash = crypto.createHash("sha256");
  const sortedFiles = [...files].sort((a, b) => a.name.localeCompare(b.name));

  hash.update(`parent:${parent || "null"}\n`);
  hash.update(`date:${date}\n`);
  hash.update(`message:${message}\n`);

  for (const file of sortedFiles) {
    hash.update(`file:${file.name}:${file.hash}\n`);
  }

  return hash.digest("hex");
}

module.exports = {
  sha256,
  computeCommitId,
};
