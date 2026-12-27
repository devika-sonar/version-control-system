const fs = require("fs").promises;
const os = require("os");
const path = require("path");
const { exists } = require("../utils/vcs");

async function initRepo(options = {}) {
  const repoPath = path.resolve(process.cwd(), ".apnaGit");
  const commitsPath = path.join(repoPath, "commits");
  const stagingPath = path.join(repoPath, "staging");
  const objectsPath = path.join(repoPath, "objects");

  try {
    if (await exists(repoPath)) {
      console.error("Repository already initialized at .apnaGit. Refusing to overwrite.");
      process.exitCode = 1;
      return;
    }

    await fs.mkdir(commitsPath, { recursive: true });
    await fs.mkdir(stagingPath, { recursive: true });
    await fs.mkdir(objectsPath, { recursive: true });

    let defaultAuthor = "unknown";
    try {
      defaultAuthor = os.userInfo().username || "unknown";
    } catch {
      defaultAuthor = "unknown";
    }

    const config = {
      author: options.author || process.env.VCS_AUTHOR || defaultAuthor,
      bucket: process.env.S3_BUCKET || "",
      region: process.env.AWS_REGION || "",
    };

    if (options.repoId || process.env.VCS_REPO_ID) {
      config.repoId = options.repoId || process.env.VCS_REPO_ID;
    }

    if (options.apiUrl || process.env.VCS_API_URL) {
      config.apiUrl = options.apiUrl || process.env.VCS_API_URL;
    }

    await fs.writeFile(
      path.join(repoPath, "config.json"),
      JSON.stringify(config, null, 2)
    );

    console.log("Repository initialised!");
  } catch (err) {
    console.error("Error initialising repository:", err.message);
    process.exitCode = 1;
  }
}

module.exports = { initRepo };
