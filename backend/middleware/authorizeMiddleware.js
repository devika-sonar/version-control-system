const mongoose = require("mongoose");
const Repository = require("../models/repoModel");
const Issue = require("../models/issueModel");

function authorizeUser(req, res, next) {
  const targetUserId = req.params.id;
  if (!mongoose.Types.ObjectId.isValid(targetUserId)) {
    return res.status(400).json({ message: "Invalid user ID." });
  }

  if (!req.user || req.user.id !== targetUserId) {
    return res.status(403).json({ message: "Forbidden: you can only modify your own profile." });
  }

  return next();
}

async function authorizeRepoOwner(req, res, next) {
  const repoId = req.params.id || req.params.repoId;
  if (!mongoose.Types.ObjectId.isValid(repoId)) {
    return res.status(400).json({ message: "Invalid repository ID." });
  }

  try {
    const repository = await Repository.findById(repoId);
    if (!repository) {
      return res.status(404).json({ message: "Repository not found." });
    }

    if (!req.user || repository.owner.toString() !== req.user.id) {
      return res.status(403).json({ message: "Forbidden: only the repository owner can perform this action." });
    }

    req.repository = repository;
    return next();
  } catch (err) {
    console.error("Error in authorizeRepoOwner:", err.message);
    return res.status(500).json({ message: "Server error." });
  }
}

async function authorizeIssueOwner(req, res, next) {
  const issueId = req.params.id;
  if (!mongoose.Types.ObjectId.isValid(issueId)) {
    return res.status(400).json({ message: "Invalid issue ID." });
  }

  try {
    const issue = await Issue.findById(issueId).populate("repository", "owner");
    if (!issue) {
      return res.status(404).json({ message: "Issue not found." });
    }

    if (!issue.repository) {
      return res.status(404).json({ message: "Parent repository not found." });
    }

    if (!req.user || issue.repository.owner.toString() !== req.user.id) {
      return res.status(403).json({ message: "Forbidden: only the repository owner can modify this issue." });
    }

    req.issue = issue;
    return next();
  } catch (err) {
    console.error("Error in authorizeIssueOwner:", err.message);
    return res.status(500).json({ message: "Server error." });
  }
}

module.exports = {
  authorizeUser,
  authorizeRepoOwner,
  authorizeIssueOwner,
};
