const express = require("express");
const userController = require("../controllers/userController");
const authMiddleware = require("../middleware/authMiddleware");
const { authorizeUser } = require("../middleware/authorizeMiddleware");

const userRouter = express.Router();

userRouter.get("/allUsers", userController.getAllUsers);
userRouter.post("/signup", userController.signup);
userRouter.post("/login", userController.login);
userRouter.get("/userProfile/:id", userController.getUserProfile);
userRouter.put(
  "/updateProfile/:id",
  authMiddleware,
  authorizeUser,
  userController.updateUserProfile
);
userRouter.delete(
  "/deleteProfile/:id",
  authMiddleware,
  authorizeUser,
  userController.deleteUserProfile
);

module.exports = userRouter;
