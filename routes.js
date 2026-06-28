const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");

/** Erreur HTTP typée, à lancer depuis n'importe quel contrôleur. */
class ApiError extends Error {
  constructor(statusCode, message, details = null) {
    super(message);
    this.statusCode = statusCode;
    this.details = details;
  }
}

/** Évite les try/catch répétitifs dans chaque route async. */
const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function signToken(payload) {
  return jwt.sign(payload, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || "7d",
  });
}
function verifyToken(token) {
  return jwt.verify(token, process.env.JWT_SECRET);
}

async function hashPassword(plain) {
  return bcrypt.hash(plain, 10);
}
async function comparePassword(plain, hash) {
  return bcrypt.compare(plain, hash);
}

/** Validation Zod -> erreur 400 propre si échec. */
function validate(schema, data) {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new ApiError(400, "Données invalides.", result.error.flatten());
  }
  return result.data;
}

module.exports = { ApiError, asyncHandler, signToken, verifyToken, hashPassword, comparePassword, validate };
