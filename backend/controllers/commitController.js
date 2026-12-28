const mongoose = require("mongoose");
const Commit = require("../models/commitModel");
const Repository = require("../models/repoModel");
const User = require("../models/userModel");
const { computeCommitId } = require("../utils/commitHash");

const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

async function createCommit(req, res) {
  const { repoId } = req.params;
  const hash = (req.body.hash || req.body.id || "").trim();
  const { parent, message, date, fileCount, files } = req.body;

  if (!mongoose.Types.ObjectId.isValid(repoId)) {
    return res.status(400).json({ error: "Invalid repository ID!" });
  }

  try {
    if (!hash) {
      return res.status(400).json({ error: "Commit hash (id) is required!" });
    }

    if (!message || !message.trim()) {
      return res.status(400).json({ error: "Commit message is required!" });
    }

    const trimmedMessage = message.trim();
    const normalizedParent = parent ? String(parent).trim() : null;

    if (!date) {
      return res.status(400).json({ error: "Commit date is required!" });
    }

    const parsedDate = new Date(date);
    if (Number.isNaN(parsedDate.getTime())) {
      return res.status(400).json({ error: "Invalid commit date!" });
    }

    if (parsedDate.getTime() > Date.now() + MAX_CLOCK_SKEW_MS) {
      return res.status(400).json({ error: "Commit date cannot be in the future." });
    }

    const normalizedFiles = Array.isArray(files)
      ? files
          .filter((f) => f && f.name && f.hash)
          .map((f) => ({ name: String(f.name), hash: String(f.hash) }))
      : [];

    const resolvedFileCount =
      fileCount !== undefined ? Number(fileCount) : normalizedFiles.length;

    if (!Number.isFinite(resolvedFileCount) || resolvedFileCount < 0) {
      return res.status(400).json({ error: "fileCount must be a non-negative number!" });
    }

    const dateForHash = typeof date === "string" ? date : parsedDate.toISOString();
    const expectedHash = computeCommitId({
      files: normalizedFiles,
      message: trimmedMessage,
      parent: normalizedParent,
      date: dateForHash,
    });

    if (hash !== expectedHash) {
      return res.status(400).json({
        error: "Commit hash mismatch: hash does not match commit contents.",
      });
    }

    if (normalizedParent !== null) {
      const parentCommit = await Commit.findOne({
        repository: repoId,
        hash: normalizedParent,
      });

      if (!parentCommit) {
        return res.status(400).json({
          error: "Parent commit does not exist in this repository.",
        });
      }

      if (parsedDate.getTime() < new Date(parentCommit.date).getTime()) {
        return res.status(400).json({
          error: "Commit date cannot be earlier than the parent commit's date.",
        });
      }
    }

    const existing = await Commit.findOne({ repository: repoId, hash });
    if (existing) {
      return res.status(409).json({
        message: "Commit already exists.",
        commit: existing,
      });
    }

    const commit = new Commit({
      repository: repoId,
      hash,
      parent: normalizedParent,
      message: trimmedMessage,
      author: req.user.id,
      date: parsedDate,
      fileCount: resolvedFileCount,
      files: normalizedFiles,
    });

    const saved = await commit.save();
    return res.status(201).json(saved);
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ message: "Commit already exists." });
    }
    console.error("Error during commit creation:", err.message);
    return res.status(500).json({ error: "Server error" });
  }
}

async function getCommitsByRepository(req, res) {
  const { repoId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(repoId)) {
    return res.status(400).json({ error: "Invalid repository ID!" });
  }

  const parsedPage = parseInt(req.query.page, 10);
  const parsedLimit = parseInt(req.query.limit, 10);
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const limit =
    Number.isFinite(parsedLimit) && parsedLimit > 0
      ? Math.min(parsedLimit, 100)
      : 10;
  const skip = (page - 1) * limit;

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

    const [commits, total] = await Promise.all([
      Commit.find({ repository: repoId })
        .sort({ date: -1, createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate("author", "username email"),
      Commit.countDocuments({ repository: repoId }),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / limit));

    return res.status(200).json({
      commits,
      pagination: {
        page,
        limit,
        total,
        totalPages,
        hasNextPage: page < totalPages,
        hasPrevPage: page > 1,
      },
    });
  } catch (err) {
    console.error("Error fetching commits:", err.message);
    return res.status(500).json({ error: "Server error" });
  }
}

async function getUserActivity(req, res) {
  const { userId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(userId)) {
    return res.status(400).json({ error: "Invalid user ID!" });
  }

  try {
    const user = await User.findById(userId).select("_id");
    if (!user) {
      return res.status(404).json({ error: "User not found!" });
    }

    const startDate = new Date();
    startDate.setUTCFullYear(startDate.getUTCFullYear() - 1);
    startDate.setUTCHours(0, 0, 0, 0);

    const rows = await Commit.aggregate([
      {
        $match: {
          author: new mongoose.Types.ObjectId(userId),
          date: { $gte: startDate },
        },
      },
      {
        $group: {
          _id: {
            $dateToString: { format: "%Y-%m-%d", date: "$date" },
          },
          count: { $sum: 1 },
        },
      },
      {
        $sort: { _id: 1 },
      },
    ]);

    const activity = rows.map((row) => ({
      date: row._id,
      count: row.count,
    }));

    const totalCommits = activity.reduce((sum, item) => sum + item.count, 0);

    return res.status(200).json({
      userId,
      totalCommits,
      activity,
    });
  } catch (err) {
    console.error("Error fetching user activity:", err.message);
    return res.status(500).json({ error: "Server error" });
  }
}

module.exports = {
  createCommit,
  getCommitsByRepository,
  getUserActivity,
};
