const mongoose = require("mongoose");
const Repository = require("../models/repoModel");
const Issue = require("../models/issueModel");

async function createIssue(req, res) {
  const { title, description, status } = req.body;
  const repoId = req.params.repoId || req.body.repository || req.body.repositoryId;

  try {
    if (!title || !description) {
      return res.status(400).json({ error: "Title and description are required!" });
    }

    if (!repoId || !mongoose.Types.ObjectId.isValid(repoId)) {
      return res.status(400).json({ error: "A valid repository ID is required!" });
    }

    const repository = await Repository.findById(repoId);
    if (!repository) {
      return res.status(404).json({ error: "Repository not found!" });
    }

    if (
      repository.visibility === false &&
      (!req.user || repository.owner.toString() !== req.user.id)
    ) {
      return res.status(404).json({ error: "Repository not found!" });
    }

    if (status !== undefined && !["open", "closed"].includes(status)) {
      return res.status(400).json({ error: "Status must be 'open' or 'closed'." });
    }

    const issue = new Issue({
      title: title.trim(),
      description,
      ...(status !== undefined ? { status } : {}),
      repository: repoId,
    });

    const savedIssue = await issue.save();

    await Repository.findByIdAndUpdate(repoId, {
      $push: { issues: savedIssue._id },
    });

    return res.status(201).json(savedIssue);
  } catch (err) {
    console.error("Error during issue creation:", err.message);
    return res.status(500).json({ error: "Server error" });
  }
}

async function updateIssueById(req, res) {
  const { id } = req.params;
  const { title, description, status } = req.body;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ error: "Invalid issue ID!" });
  }

  try {
    const issue = await Issue.findById(id);
    if (!issue) {
      return res.status(404).json({ error: "Issue not found!" });
    }

    if (title !== undefined) {
      issue.title = title.trim();
    }

    if (description !== undefined) {
      issue.description = description;
    }

    if (status !== undefined) {
      if (!["open", "closed"].includes(status)) {
        return res.status(400).json({ error: "Status must be 'open' or 'closed'." });
      }
      issue.status = status;
    }

    const updatedIssue = await issue.save();

    return res.json({ message: "Issue updated", issue: updatedIssue });
  } catch (err) {
    console.error("Error during issue update:", err.message);
    return res.status(500).json({ error: "Server error" });
  }
}

async function deleteIssueById(req, res) {
  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ error: "Invalid issue ID!" });
  }

  try {
    const issue = await Issue.findByIdAndDelete(id);
    if (!issue) {
      return res.status(404).json({ error: "Issue not found!" });
    }

    await Repository.findByIdAndUpdate(issue.repository, {
      $pull: { issues: issue._id },
    });

    return res.json({ message: "Issue deleted", issue });
  } catch (err) {
    console.error("Error during issue deletion:", err.message);
    return res.status(500).json({ error: "Server error" });
  }
}

async function getAllIssues(req, res) {
  const { repoId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(repoId)) {
    return res.status(400).json({ error: "Invalid repository ID!" });
  }

  try {
    const repository = await Repository.findById(repoId);
    if (!repository) {
      return res.status(404).json({ error: "Repository not found!" });
    }

    if (
      repository.visibility === false &&
      (!req.user || repository.owner.toString() !== req.user.id)
    ) {
      return res.status(404).json({ error: "Repository not found!" });
    }

    const issues = await Issue.find({ repository: repoId });
    return res.status(200).json(issues);
  } catch (err) {
    console.error("Error during fetching issues:", err.message);
    return res.status(500).json({ error: "Server error" });
  }
}

async function getIssueById(req, res) {
  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ error: "Invalid issue ID!" });
  }

  try {
    const issue = await Issue.findById(id);
    if (!issue) {
      return res.status(404).json({ error: "Issue not found!" });
    }

    const repository = await Repository.findById(issue.repository);
    if (
      !repository ||
      (repository.visibility === false &&
        (!req.user || repository.owner.toString() !== req.user.id))
    ) {
      return res.status(404).json({ error: "Issue not found!" });
    }

    return res.json(issue);
  } catch (err) {
    console.error("Error during fetching issue:", err.message);
    return res.status(500).json({ error: "Server error" });
  }
}

module.exports = {
  createIssue,
  updateIssueById,
  deleteIssueById,
  getAllIssues,
  getIssueById,
};
