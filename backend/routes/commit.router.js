const express = require("express");
const commitController = require("../controllers/commitController");
const authMiddleware = require("../middleware/authMiddleware");
const { optionalAuth } = require("../middleware/authMiddleware");
const { authorizeRepoOwner } = require("../middleware/authorizeMiddleware");

const commitRouter = express.Router();

commitRouter.post(
  "/repo/:repoId/commits",
  authMiddleware,
  authorizeRepoOwner,
  commitController.createCommit
);
commitRouter.get("/repo/:repoId/commits", optionalAuth, commitController.getCommitsByRepository);
commitRouter.get("/user/:userId/activity", commitController.getUserActivity);

module.exports = commitRouter;
