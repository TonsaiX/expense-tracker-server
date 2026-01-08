import express from "express";
import { z } from "zod";
import { query } from "../db.js";
import { sha256, signAccessToken, signRefreshToken, verifyRefreshToken } from "../auth.js";
import { hashPassword, verifyPassword } from "../password.js";

const router = express.Router();

const registerSchema = z.object({
  name: z.string().trim().min(2).max(60),
  email: z.string().trim().email().max(120),
  password: z.string().min(8).max(200)
});

const loginSchema = z.object({
  email: z.string().trim().email().max(120),
  password: z.string().min(1).max(200)
});

function cookieOptions() {
  const secure = String(process.env.COOKIE_SECURE || "false") === "true";
  const sameSite = process.env.COOKIE_SAMESITE || "lax";
  return {
    httpOnly: true,
    secure,
    sameSite,
    path: "/api/auth"
  };
}

function setRefreshCookie(res, token) {
  res.cookie("refresh_token", token, { ...cookieOptions(), maxAge: 7 * 24 * 60 * 60 * 1000 });
}
function clearRefreshCookie(res) {
  res.clearCookie("refresh_token", cookieOptions());
}

// POST /api/auth/register
router.post("/register", async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: "Invalid payload", issues: parsed.error.issues });
  }

  const { name, email, password } = parsed.data;

  const existing = await query(`SELECT id FROM users WHERE email = $1`, [email]);
  if (existing.rows[0]) return res.status(409).json({ message: "Email already in use" });

  const passwordHash = hashPassword(password);

  const created = await query(
    `INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING id, name, email`,
    [name, email, passwordHash]
  );
  const user = created.rows[0];

  // create refresh session row then sign token with session id
  const tmp = await query(
    `INSERT INTO refresh_sessions (user_id, token_hash, expires_at)
     VALUES ($1, 'pending', now() + interval '7 days')
     RETURNING id, user_id`,
    [user.id]
  );
  const session = tmp.rows[0];

  const refreshToken = signRefreshToken(session);
  await query(`UPDATE refresh_sessions SET token_hash = $1 WHERE id = $2`, [sha256(refreshToken), session.id]);

  const accessToken = signAccessToken(user);
  setRefreshCookie(res, refreshToken);

  res.status(201).json({ accessToken, user });
});

// POST /api/auth/login
router.post("/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: "Invalid payload", issues: parsed.error.issues });
  }

  const { email, password } = parsed.data;

  const r = await query(`SELECT id, name, email, password_hash FROM users WHERE email = $1`, [email]);
  const user = r.rows[0];
  if (!user) return res.status(401).json({ message: "Invalid credentials" });

  const ok = verifyPassword(password, user.password_hash);
  if (!ok) return res.status(401).json({ message: "Invalid credentials" });

  const tmp = await query(
    `INSERT INTO refresh_sessions (user_id, token_hash, expires_at)
     VALUES ($1, 'pending', now() + interval '7 days')
     RETURNING id, user_id`,
    [user.id]
  );
  const session = tmp.rows[0];

  const refreshToken = signRefreshToken(session);
  await query(`UPDATE refresh_sessions SET token_hash = $1 WHERE id = $2`, [sha256(refreshToken), session.id]);

  const accessToken = signAccessToken({ id: user.id, name: user.name, email: user.email });
  setRefreshCookie(res, refreshToken);

  res.json({ accessToken, user: { id: user.id, name: user.name, email: user.email } });
});

// POST /api/auth/refresh
router.post("/refresh", async (req, res) => {
  const token = req.cookies?.refresh_token;
  if (!token) return res.status(401).json({ message: "Unauthorized" });

  let payload;
  try {
    payload = verifyRefreshToken(token);
  } catch {
    return res.status(401).json({ message: "Unauthorized" });
  }

  const tokenHash = sha256(token);
  const sid = payload.sid;
  const userId = payload.sub;

  const r = await query(
    `
    SELECT rs.id, rs.user_id, rs.expires_at, u.name, u.email
    FROM refresh_sessions rs
    JOIN users u ON u.id = rs.user_id
    WHERE rs.id = $1 AND rs.user_id = $2 AND rs.token_hash = $3
    `,
    [sid, userId, tokenHash]
  );

  const row = r.rows[0];
  if (!row) return res.status(401).json({ message: "Unauthorized" });

  // rotate: delete old session, create new
  await query(`DELETE FROM refresh_sessions WHERE id = $1`, [sid]);

  const tmp = await query(
    `INSERT INTO refresh_sessions (user_id, token_hash, expires_at)
     VALUES ($1, 'pending', now() + interval '7 days')
     RETURNING id, user_id`,
    [userId]
  );
  const session = tmp.rows[0];

  const newRefreshToken = signRefreshToken(session);
  await query(`UPDATE refresh_sessions SET token_hash = $1 WHERE id = $2`, [sha256(newRefreshToken), session.id]);

  setRefreshCookie(res, newRefreshToken);

  const accessToken = signAccessToken({ id: userId, email: row.email, name: row.name });

  res.json({
    accessToken,
    user: { id: userId, name: row.name, email: row.email }
  });
});

// POST /api/auth/logout
router.post("/logout", async (req, res) => {
  const token = req.cookies?.refresh_token;
  if (token) {
    const tokenHash = sha256(token);
    await query(`DELETE FROM refresh_sessions WHERE token_hash = $1`, [tokenHash]);
  }
  clearRefreshCookie(res);
  res.json({ ok: true });
});

export default router;
