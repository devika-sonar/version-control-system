const express = require("express");
const issueController = require("../controllers/issueController");
const authMiddleware = require("../middleware/authMiddleware");
const { optionalAuth } = require("../middleware/authMiddleware");
const { authorizeIssueOwner } = require("../middleware/authorizeMiddleware");

const issueRouter = express.Router();

issueRouter.post("/issue/create", authMiddleware, issueController.createIssue);
issueRouter.post("/repo/:repoId/issues", authMiddleware, issueController.createIssue);
issueRouter.get("/repo/:repoId/issues", optionalAuth, issueController.getAllIssues);
issueRouter.put(
  "/issue/update/:id",
  authMiddleware,
  authorizeIssueOwner,
  issueController.updateIssueById
);
issueRouter.delete(
  "/issue/delete/:id",
  authMiddleware,
  authorizeIssueOwner,
  issueController.deleteIssueById
);
issueRouter.get("/issue/:id", optionalAuth, issueController.getIssueById);

module.exports = issueRouter;
