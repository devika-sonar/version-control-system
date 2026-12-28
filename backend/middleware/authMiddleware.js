const jwt = require("jsonwebtoken");

function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Authentication token required." });
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return res.status(401).json({ message: "Authentication token required." });
  }

  const secret = process.env.JWT_SECRET_KEY;
  if (!secret) {
    console.error("JWT_SECRET_KEY is not configured in environment variables.");
    return res.status(500).json({ message: "Server auth configuration error." });
  }

  try {
    const decoded = jwt.verify(token, secret);
    req.user = { id: decoded.id };
    return next();
  } catch (err) {
    return res.status(401).json({ message: "Invalid or expired token." });
  }
}

function optionalAuth(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return next();
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return next();
  }

  const secret = process.env.JWT_SECRET_KEY;
  if (!secret) {
    return next();
  }

  try {
    const decoded = jwt.verify(token, secret);
    req.user = { id: decoded.id };
  } catch {
    // Ignore invalid/expired token for optional auth and proceed unauthenticated
  }

  return next();
}

module.exports = authMiddleware;
module.exports.optionalAuth = optionalAuth;
