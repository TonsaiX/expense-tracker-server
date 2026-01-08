import jwt from "jsonwebtoken";
import crypto from "node:crypto";

const ACCESS_SECRET = process.env.JWT_ACCESS_SECRET;
const REFRESH_SECRET = process.env.JWT_REFRESH_SECRET;
const ACCESS_TTL = process.env.ACCESS_TOKEN_TTL || "15m";
const REFRESH_TTL = process.env.REFRESH_TOKEN_TTL || "7d";

if (!ACCESS_SECRET || !REFRESH_SECRET) {
  console.error("Missing JWT secrets in .env");
  process.exit(1);
}

export function signAccessToken(user) {
  return jwt.sign(
    { sub: user.id, email: user.email, name: user.name },
    ACCESS_SECRET,
    { expiresIn: ACCESS_TTL }
  );
}

export function signRefreshToken(session) {
  // session: { id, user_id }
  return jwt.sign(
    { sid: session.id, sub: session.user_id },
    REFRESH_SECRET,
    { expiresIn: REFRESH_TTL }
  );
}

export function verifyAccessToken(token) {
  return jwt.verify(token, ACCESS_SECRET);
}

export function verifyRefreshToken(token) {
  return jwt.verify(token, REFRESH_SECRET);
}

export function sha256(text) {
  return crypto.createHash("sha256").update(text).digest("hex");
}

export function cookieOptions() {
  const rawSameSite = String(process.env.COOKIE_SAMESITE || "lax").toLowerCase();
  const sameSite =
    rawSameSite === "none" ? "none" :
    rawSameSite === "strict" ? "strict" :
    "lax";

  const secureEnv = String(process.env.COOKIE_SECURE || "false") === "true";
  const secure = sameSite === "none" ? true : secureEnv;

  return {
    httpOnly: true,
    secure,
    sameSite,
    path: "/api/auth"
  };
}

