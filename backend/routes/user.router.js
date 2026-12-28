const express = require("express");
const { rateLimit } = require("express-rate-limit");
const userController = require("../controllers/userController");
const authMiddleware = require("../middleware/authMiddleware");
const { authorizeUser } = require("../middleware/authorizeMiddleware");

const userRouter = express.Router();

const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many authentication attempts. Please try again later." },
});

userRouter.get("/allUsers", authMiddleware, userController.getAllUsers);
userRouter.post("/signup", authRateLimiter, userController.signup);
userRouter.post("/login", authRateLimiter, userController.login);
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
