import express from "express";
import { z } from "zod";
import { query } from "../db.js";
import { requireAuth } from "../middleware/authMiddleware.js";
import { verifyPassword, hashPassword } from "../password.js";
import { sha256, signAccessToken, signRefreshToken } from "../auth.js";

const router = express.Router();
router.use(requireAuth);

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

// GET /api/account
router.get("/", async (req, res) => {
  const r = await query(`SELECT id, name, email, created_at FROM users WHERE id = $1`, [req.user.id]);
  const u = r.rows[0];
  if (!u) return res.status(404).json({ message: "User not found" });

  res.json({
    id: u.id,
    name: u.name,
    email: u.email,
    createdAt: u.created_at
  });
});

// PUT /api/account  (update profile: name/email)
router.put("/", async (req, res) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(60),
    email: z.string().trim().email().max(120)
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: "Invalid payload", issues: parsed.error.issues });
  }

  const { name, email } = parsed.data;

  // check email unique (if changing)
  const exists = await query(`SELECT id FROM users WHERE email = $1 AND id <> $2`, [email, req.user.id]);
  if (exists.rows[0]) return res.status(409).json({ message: "Email already in use" });

  const r = await query(
    `UPDATE users SET name = $1, email = $2 WHERE id = $3 RETURNING id, name, email`,
    [name, email, req.user.id]
  );

  res.json({ user: r.rows[0] });
});

// POST /api/account/change-password
router.post("/change-password", async (req, res) => {
  const schema = z.object({
    currentPassword: z.string().min(1).max(200),
    newPassword: z.string().min(8).max(200)
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: "Invalid payload", issues: parsed.error.issues });
  }

  const { currentPassword, newPassword } = parsed.data;
  if (currentPassword === newPassword) {
    return res.status(400).json({ message: "New password must be different" });
  }

  const r = await query(`SELECT id, name, email, password_hash FROM users WHERE id = $1`, [req.user.id]);
  const u = r.rows[0];
  if (!u) return res.status(404).json({ message: "User not found" });

  const ok = verifyPassword(currentPassword, u.password_hash);
  if (!ok) return res.status(401).json({ message: "Invalid current password" });

  const newHash = hashPassword(newPassword);
  await query(`UPDATE users SET password_hash = $1 WHERE id = $2`, [newHash, req.user.id]);

  // ✅ Production behavior: revoke all refresh sessions and issue a new rotated session
  await query(`DELETE FROM refresh_sessions WHERE user_id = $1`, [req.user.id]);

  const tmp = await query(
    `INSERT INTO refresh_sessions (user_id, token_hash, expires_at)
     VALUES ($1, 'pending', now() + interval '7 days')
     RETURNING id, user_id`,
    [req.user.id]
  );
  const session = tmp.rows[0];

  const refreshToken = signRefreshToken(session);
  await query(`UPDATE refresh_sessions SET token_hash = $1 WHERE id = $2`, [sha256(refreshToken), session.id]);

  const user = { id: u.id, name: u.name, email: u.email };
  const accessToken = signAccessToken(user);
  setRefreshCookie(res, refreshToken);

  res.json({ ok: true, accessToken, user });
});

export default router;
