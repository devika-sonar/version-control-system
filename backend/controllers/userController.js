const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const User = require("../models/userModel");
const Repository = require("../models/repoModel");
const Issue = require("../models/issueModel");
const Commit = require("../models/commitModel");

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function signup(req, res) {
  const { username, password, email } = req.body;

  try {
    if (!username || !email || !password) {
      return res.status(400).json({
        message: "Username, email, and password are required.",
      });
    }

    const normalizedUsername = username.trim();
    const normalizedEmail = email.trim().toLowerCase();

    if (!EMAIL_REGEX.test(normalizedEmail)) {
      return res.status(400).json({ message: "Please provide a valid email address." });
    }

    if (typeof password !== "string" || password.length < 8) {
      return res.status(400).json({ message: "Password must be at least 8 characters long." });
    }

    const existingUser = await User.findOne({
      $or: [{ username: normalizedUsername }, { email: normalizedEmail }],
    });

    if (existingUser) {
      if (existingUser.email === normalizedEmail) {
        return res.status(409).json({ message: "An account with this email already exists." });
      }
      return res.status(409).json({ message: "Username is already taken." });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    const newUser = new User({
      username: normalizedUsername,
      email: normalizedEmail,
      password: hashedPassword,
    });

    const user = await newUser.save();

    if (!process.env.JWT_SECRET_KEY) {
      console.error("JWT_SECRET_KEY is not configured.");
      return res.status(500).json({ message: "Server auth configuration error." });
    }

    const token = jwt.sign(
      { id: user._id.toString() },
      process.env.JWT_SECRET_KEY,
      { expiresIn: "1h" }
    );

    return res.status(201).json({ token, userId: user._id });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ message: "Username or email already exists." });
    }
    console.error("Error during signup:", err.message);
    return res.status(500).json({ message: "Server error" });
  }
}

async function login(req, res) {
  const { email, password } = req.body;

  try {
    if (!email || !password) {
      return res.status(400).json({ message: "Email and password are required." });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const user = await User.findOne({ email: normalizedEmail });
    if (!user) {
      return res.status(400).json({ message: "Invalid credentials!" });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(400).json({ message: "Invalid credentials!" });
    }

    if (!process.env.JWT_SECRET_KEY) {
      console.error("JWT_SECRET_KEY is not configured.");
      return res.status(500).json({ message: "Server auth configuration error." });
    }

    const token = jwt.sign(
      { id: user._id.toString() },
      process.env.JWT_SECRET_KEY,
      { expiresIn: "1h" }
    );

    return res.json({ token, userId: user._id });
  } catch (err) {
    console.error("Error during login:", err.message);
    return res.status(500).json({ message: "Server error" });
  }
}

async function getAllUsers(req, res) {
  try {
    const users = await User.find({}).select("_id username");
    return res.json(users);
  } catch (err) {
    console.error("Error during fetching users:", err.message);
    return res.status(500).json({ message: "Server error" });
  }
}

async function getUserProfile(req, res) {
  const currentID = req.params.id;

  if (!mongoose.Types.ObjectId.isValid(currentID)) {
    return res.status(400).json({ message: "Invalid user ID." });
  }

  try {
    const user = await User.findById(currentID).select("-password");

    if (!user) {
      return res.status(404).json({ message: "User not found!" });
    }

    return res.json(user);
  } catch (err) {
    console.error("Error during fetching user profile:", err.message);
    return res.status(500).json({ message: "Server error" });
  }
}

async function updateUserProfile(req, res) {
  const currentID = req.params.id;
  const { email, password } = req.body;

  if (!mongoose.Types.ObjectId.isValid(currentID)) {
    return res.status(400).json({ message: "Invalid user ID." });
  }

  try {
    const updateFields = {};

    if (email !== undefined) {
      const normalizedEmail = email.trim().toLowerCase();
      if (!EMAIL_REGEX.test(normalizedEmail)) {
        return res.status(400).json({ message: "Please provide a valid email address." });
      }
      updateFields.email = normalizedEmail;
    }

    if (password !== undefined) {
      if (typeof password !== "string" || password.length < 8) {
        return res.status(400).json({ message: "Password must be at least 8 characters long." });
      }
      const salt = await bcrypt.genSalt(10);
      updateFields.password = await bcrypt.hash(password, salt);
    }

    if (Object.keys(updateFields).length === 0) {
      return res.status(400).json({ message: "No valid fields provided for update." });
    }

    const updatedUser = await User.findByIdAndUpdate(
      currentID,
      { $set: updateFields },
      { new: true, runValidators: true }
    ).select("-password");

    if (!updatedUser) {
      return res.status(404).json({ message: "User not found!" });
    }

    return res.json(updatedUser);
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ message: "Email is already in use." });
    }
    console.error("Error during updating user profile:", err.message);
    return res.status(500).json({ message: "Server error" });
  }
}

async function deleteUserProfile(req, res) {
  const currentID = req.params.id;

  if (!mongoose.Types.ObjectId.isValid(currentID)) {
    return res.status(400).json({ message: "Invalid user ID." });
  }

  try {
    const result = await User.deleteOne({ _id: currentID });

    if (result.deletedCount === 0) {
      return res.status(404).json({ message: "User not found!" });
    }

    const userRepos = await Repository.find({ owner: currentID }).select("_id");
    const repoIds = userRepos.map((repo) => repo._id);

    const cascadeOps = [
      Commit.deleteMany({ author: currentID }),
      User.updateMany(
        { followedUsers: currentID },
        { $pull: { followedUsers: currentID } }
      ),
    ];

    if (repoIds.length > 0) {
      cascadeOps.push(
        Issue.deleteMany({ repository: { $in: repoIds } }),
        Commit.deleteMany({ repository: { $in: repoIds } }),
        Repository.deleteMany({ _id: { $in: repoIds } }),
        User.updateMany(
          { starRepos: { $in: repoIds } },
          { $pull: { starRepos: { $in: repoIds } } }
        )
      );
    }

    await Promise.all(cascadeOps);

    return res.json({ message: "User Profile Deleted!" });
  } catch (err) {
    console.error("Error during deleting user profile:", err.message);
    return res.status(500).json({ message: "Server error" });
  }
}

module.exports = {
  getAllUsers,
  signup,
  login,
  getUserProfile,
  updateUserProfile,
  deleteUserProfile,
};
