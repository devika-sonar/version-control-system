const fs = require("fs");
const path = require("path");
const { S3Client } = require("@aws-sdk/client-s3");

function readRepoConfig(cwd = process.cwd()) {
  const configPath = path.resolve(cwd, ".apnaGit", "config.json");
  if (!fs.existsSync(configPath)) {
    return {};
  }

  try {
    const raw = fs.readFileSync(configPath, "utf8");
    return JSON.parse(raw);
  } catch (err) {
    throw new Error(`Failed to parse .apnaGit/config.json: ${err.message}`);
  }
}

function getS3Config(cwd = process.cwd()) {
  const repoConfig = readRepoConfig(cwd);
  const bucket = repoConfig.bucket || process.env.S3_BUCKET || "";
  const region = repoConfig.region || process.env.AWS_REGION || "";

  if (!bucket) {
    throw new Error(
      "S3 bucket is not configured. Set S3_BUCKET in your environment or in .apnaGit/config.json before running push/pull."
    );
  }

  if (!region) {
    throw new Error(
      "AWS region is not configured. Set AWS_REGION in your environment or in .apnaGit/config.json before running push/pull."
    );
  }

  const s3 = new S3Client({ region });
  return { s3, S3_BUCKET: bucket, region };
}

function formatAwsError(err) {
  if (
    err.name === "CredentialsProviderError" ||
    err.name === "UnrecognizedClientException" ||
    err.name === "InvalidAccessKeyId" ||
    err.name === "SignatureDoesNotMatch" ||
    /credentials/i.test(err.message || "")
  ) {
    return "AWS credentials are not configured or are invalid. Set AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY (or configure your AWS profile/role).";
  }
  return err.message || String(err);
}

module.exports = { getS3Config, readRepoConfig, formatAwsError };
