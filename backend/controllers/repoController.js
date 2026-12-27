const mongoose = require("mongoose");
const Repository = require("../models/repoModel");
const User = require("../models/userModel");

async function createRepository(req, res) {
  const { name, issues, content, description, visibility } = req.body;
  const ownerId = req.body.owner || (req.user && req.user.id);

  try {
    if (!name || !name.trim()) {
      return res.status(400).json({ error: "Repository name is required!" });
    }

    if (!ownerId || !mongoose.Types.ObjectId.isValid(ownerId)) {
      return res.status(400).json({ error: "Invalid User ID!" });
    }

    if (req.user && ownerId.toString() !== req.user.id) {
      return res.status(403).json({ error: "Forbidden: cannot create a repository for another user." });
    }

    const owner = await User.findById(ownerId);
    if (!owner) {
      return res.status(404).json({ error: "Owner user not found!" });
    }

    const newRepository = new Repository({
      name: name.trim(),
      description,
      visibility: visibility !== undefined ? Boolean(visibility) : true,
      owner: ownerId,
      content: content || [],
      issues: issues || [],
    });

    const result = await newRepository.save();

    await User.findByIdAndUpdate(ownerId, {
      $push: { repositories: result._id },
    });

    return res.status(201).json({
      message: "Repository created!",
      repositoryID: result._id,
      repository: result,
    });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ error: "A repository with this name already exists." });
    }
    console.error("Error during repository creation:", err.message);
    return res.status(500).json({ error: "Server error" });
  }
}

async function getAllRepositories(req, res) {
  try {
    const repositories = await Repository.find({})
      .populate("owner", "-password")
      .populate("issues");

    return res.json(repositories);
  } catch (err) {
    console.error("Error during fetching repositories:", err.message);
    return res.status(500).json({ error: "Server error" });
  }
}

async function fetchRepositoryById(req, res) {
  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ error: "Invalid repository ID!" });
  }

  try {
    const repository = await Repository.findOne({ _id: id })
      .populate("owner", "-password")
      .populate("issues");

    if (!repository) {
      return res.status(404).json({ error: "Repository not found!" });
    }

    return res.json(repository);
  } catch (err) {
    console.error("Error during fetching repository:", err.message);
    return res.status(500).json({ error: "Server error" });
  }
}

async function fetchRepositoryByName(req, res) {
  const { name } = req.params;

  try {
    const repository = await Repository.findOne({ name })
      .populate("owner", "-password")
      .populate("issues");

    if (!repository) {
      return res.status(404).json({ error: "Repository not found!" });
    }

    return res.json(repository);
  } catch (err) {
    console.error("Error during fetching repository:", err.message);
    return res.status(500).json({ error: "Server error" });
  }
}

async function fetchRepositoriesForCurrentUser(req, res) {
  const { userID } = req.params;

  if (!mongoose.Types.ObjectId.isValid(userID)) {
    return res.status(400).json({ error: "Invalid user ID!" });
  }

  try {
    const repositories = await Repository.find({ owner: userID })
      .populate("owner", "-password")
      .populate("issues");

    if (!repositories || repositories.length === 0) {
      return res.status(200).json({ message: "No repositories found.", repositories: [] });
    }

    return res.status(200).json({ message: "Repositories found!", repositories });
  } catch (err) {
    console.error("Error during fetching user repositories:", err.message);
    return res.status(500).json({ error: "Server error" });
  }
}

async function updateRepositoryById(req, res) {
  const { id } = req.params;
  const { content, description, name, visibility } = req.body;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ error: "Invalid repository ID!" });
  }

  try {
    const repository = req.repository || (await Repository.findById(id));
    if (!repository) {
      return res.status(404).json({ error: "Repository not found!" });
    }

    if (content !== undefined) {
      if (Array.isArray(content)) {
        repository.content.push(...content);
      } else {
        repository.content.push(content);
      }
    }

    if (description !== undefined) {
      repository.description = description;
    }

    if (name !== undefined) {
      repository.name = name.trim();
    }

    if (visibility !== undefined) {
      repository.visibility = Boolean(visibility);
    }

    const updatedRepository = await repository.save();

    return res.json({
      message: "Repository updated successfully!",
      repository: updatedRepository,
    });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ error: "A repository with this name already exists." });
    }
    console.error("Error during updating repository:", err.message);
    return res.status(500).json({ error: "Server error" });
  }
}

async function toggleVisibilityById(req, res) {
  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ error: "Invalid repository ID!" });
  }

  try {
    const repository = req.repository || (await Repository.findById(id));
    if (!repository) {
      return res.status(404).json({ error: "Repository not found!" });
    }

    repository.visibility = !repository.visibility;
    const updatedRepository = await repository.save();

    return res.json({
      message: "Repository visibility toggled successfully!",
      repository: updatedRepository,
    });
  } catch (err) {
    console.error("Error during toggling visibility:", err.message);
    return res.status(500).json({ error: "Server error" });
  }
}

async function deleteRepositoryById(req, res) {
  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ error: "Invalid repository ID!" });
  }

  try {
    const repository = await Repository.findByIdAndDelete(id);
    if (!repository) {
      return res.status(404).json({ error: "Repository not found!" });
    }

    await User.findByIdAndUpdate(repository.owner, {
      $pull: { repositories: repository._id },
    });

    return res.json({ message: "Repository deleted successfully!" });
  } catch (err) {
    console.error("Error during deleting repository:", err.message);
    return res.status(500).json({ error: "Server error" });
  }
}

module.exports = {
  createRepository,
  getAllRepositories,
  fetchRepositoryById,
  fetchRepositoryByName,
  fetchRepositoriesForCurrentUser,
  updateRepositoryById,
  toggleVisibilityById,
  deleteRepositoryById,
};
