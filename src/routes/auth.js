import express from "express"; // นำเข้า express เพื่อใช้ในการสร้างแอปพลิเคชันและจัดการ routing
import { z } from "zod"; // นำเข้า zod สำหรับการตรวจสอบและแปลงข้อมูล
import { query } from "../db.js"; // นำเข้าฟังก์ชัน query สำหรับเชื่อมต่อฐานข้อมูล
import { sha256, signAccessToken, signRefreshToken, verifyRefreshToken } from "../auth.js"; // นำเข้าฟังก์ชันสำหรับการสร้างและตรวจสอบ token
import { hashPassword, verifyPassword } from "../password.js"; // นำเข้าฟังก์ชันตรวจสอบรหัสผ่านและแฮชรหัสผ่าน

const router = express.Router(); // สร้าง instance ของ express.Router() สำหรับจัดการ routing

// Schema สำหรับการลงทะเบียน (register)
const registerSchema = z.object({
  name: z.string().trim().min(2).max(60), // ตรวจสอบชื่อ
  email: z.string().trim().email().max(120), // ตรวจสอบอีเมล
  password: z.string().min(8).max(200) // ตรวจสอบรหัสผ่าน
});

// Schema สำหรับการเข้าสู่ระบบ (login)
const loginSchema = z.object({
  email: z.string().trim().email().max(120), // ตรวจสอบอีเมล
  password: z.string().min(1).max(200) // ตรวจสอบรหัสผ่าน
});

// ฟังก์ชันสำหรับตั้งค่าคุกกี้
function cookieOptions() {
  const secure = String(process.env.COOKIE_SECURE || "false") === "true"; // ตรวจสอบว่าใช้การเข้ารหัส SSL หรือไม่
  const sameSite = process.env.COOKIE_SAMESITE || "lax"; // กำหนดการตั้งค่า sameSite ของคุกกี้
  return {
    httpOnly: true, // ป้องกันการเข้าถึงคุกกี้จาก JavaScript
    secure, // ตั้งค่า secure ถ้าเป็น HTTPS
    sameSite, // ตั้งค่า sameSite ของคุกกี้
    path: "/api/auth" // ตั้งค่าพาธที่คุกกี้จะถูกส่งไป
  };
}

// ฟังก์ชันสำหรับตั้งค่า refresh token ในคุกกี้
function setRefreshCookie(res, token) {
  res.cookie("refresh_token", token, { ...cookieOptions(), maxAge: 7 * 24 * 60 * 60 * 1000 }); // ตั้งค่าอายุคุกกี้ 7 วัน
}

// ฟังก์ชันสำหรับลบ refresh token จากคุกกี้
function clearRefreshCookie(res) {
  res.clearCookie("refresh_token", cookieOptions()); // ลบคุกกี้ refresh_token
}

// POST /api/auth/register สำหรับการลงทะเบียนผู้ใช้ใหม่
router.post("/register", async (req, res) => {
  const parsed = registerSchema.safeParse(req.body); // ตรวจสอบข้อมูลการลงทะเบียน
  if (!parsed.success) {
    return res.status(400).json({ message: "Invalid payload", issues: parsed.error.issues }); // ส่ง error 400 หากข้อมูลไม่ถูกต้อง
  }

  const { name, email, password } = parsed.data;

  // ตรวจสอบว่าอีเมลนี้เคยถูกใช้หรือไม่
  const existing = await query(`SELECT id FROM users WHERE email = $1`, [email]);
  if (existing.rows[0]) return res.status(409).json({ message: "Email already in use" }); // ส่ง error 409 หากอีเมลมีการใช้งานแล้ว

  const passwordHash = hashPassword(password); // แฮชรหัสผ่านใหม่

  // สร้างผู้ใช้ใหม่ในฐานข้อมูล
  const created = await query(
    `INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING id, name, email`,
    [name, email, passwordHash]
  );
  const user = created.rows[0];

  // สร้าง session สำหรับ refresh token และเซ็นชื่อ token
  const tmp = await query(
    `INSERT INTO refresh_sessions (user_id, token_hash, expires_at)
     VALUES ($1, 'pending', now() + interval '7 days')
     RETURNING id, user_id`,
    [user.id]
  );
  const session = tmp.rows[0];

  const refreshToken = signRefreshToken(session); // สร้าง refresh token
  await query(`UPDATE refresh_sessions SET token_hash = $1 WHERE id = $2`, [sha256(refreshToken), session.id]); // อัปเดต token hash ในฐานข้อมูล

  const accessToken = signAccessToken(user); // สร้าง access token
  setRefreshCookie(res, refreshToken); // ตั้งค่า refresh token ในคุกกี้

  res.status(201).json({ accessToken, user }); // ส่งข้อมูลผู้ใช้และ access token กลับ
});

// POST /api/auth/login สำหรับการเข้าสู่ระบบ
router.post("/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body); // ตรวจสอบข้อมูลการเข้าสู่ระบบ
  if (!parsed.success) {
    return res.status(400).json({ message: "Invalid payload", issues: parsed.error.issues }); // ส่ง error 400 หากข้อมูลไม่ถูกต้อง
  }

  const { email, password } = parsed.data;

  // ตรวจสอบผู้ใช้จากฐานข้อมูล
  const r = await query(`SELECT id, name, email, password_hash FROM users WHERE email = $1`, [email]);
  const user = r.rows[0];
  if (!user) return res.status(401).json({ message: "Invalid credentials" }); // ส่ง error 401 หากไม่พบผู้ใช้

  const ok = verifyPassword(password, user.password_hash); // ตรวจสอบรหัสผ่าน
  if (!ok) return res.status(401).json({ message: "Invalid credentials" }); // ส่ง error 401 หากรหัสผ่านไม่ถูกต้อง

  // สร้าง refresh session และ refresh token
  const tmp = await query(
    `INSERT INTO refresh_sessions (user_id, token_hash, expires_at)
     VALUES ($1, 'pending', now() + interval '7 days')
     RETURNING id, user_id`,
    [user.id]
  );
  const session = tmp.rows[0];

  const refreshToken = signRefreshToken(session); // สร้าง refresh token
  await query(`UPDATE refresh_sessions SET token_hash = $1 WHERE id = $2`, [sha256(refreshToken), session.id]); // อัปเดต token hash ในฐานข้อมูล

  const accessToken = signAccessToken({ id: user.id, name: user.name, email: user.email }); // สร้าง access token
  setRefreshCookie(res, refreshToken); // ตั้งค่า refresh token ในคุกกี้

  res.json({ accessToken, user: { id: user.id, name: user.name, email: user.email } }); // ส่งข้อมูลผู้ใช้และ access token กลับ
});

// POST /api/auth/refresh สำหรับการหมุน refresh token ใหม่
router.post("/refresh", async (req, res) => {
  const token = req.cookies?.refresh_token; // รับค่า refresh token จากคุกกี้
  if (!token) return res.status(401).json({ message: "Unauthorized" }); // ส่ง error 401 หากไม่พบ token

  let payload;
  try {
    payload = verifyRefreshToken(token); // ตรวจสอบ refresh token
  } catch {
    return res.status(401).json({ message: "Unauthorized" }); // ส่ง error 401 หาก token ไม่ถูกต้อง
  }

  const tokenHash = sha256(token); // แฮช refresh token
  const sid = payload.sid; // session id จาก payload
  const userId = payload.sub; // user id จาก payload

  // ตรวจสอบ session ที่ตรงกับข้อมูลจาก token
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
  if (!row) return res.status(401).json({ message: "Unauthorized" }); // ส่ง error 401 หากไม่พบ session

  // หมุน session: ลบ session เก่าและสร้าง session ใหม่
  await query(`DELETE FROM refresh_sessions WHERE id = $1`, [sid]);

  const tmp = await query(
    `INSERT INTO refresh_sessions (user_id, token_hash, expires_at)
     VALUES ($1, 'pending', now() + interval '7 days')
     RETURNING id, user_id`,
    [userId]
  );
  const session = tmp.rows[0];

  const newRefreshToken = signRefreshToken(session); // สร้าง refresh token ใหม่
  await query(`UPDATE refresh_sessions SET token_hash = $1 WHERE id = $2`, [sha256(newRefreshToken), session.id]); // อัปเดต token hash ใหม่ในฐานข้อมูล

  setRefreshCookie(res, newRefreshToken); // ตั้งค่า refresh token ใหม่ในคุกกี้

  const accessToken = signAccessToken({ id: userId, email: row.email, name: row.name }); // สร้าง access token ใหม่

  res.json({
    accessToken,
    user: { id: userId, name: row.name, email: row.email }
  }); // ส่งข้อมูลผู้ใช้และ access token กลับ
});

// POST /api/auth/logout สำหรับการออกจากระบบ
router.post("/logout", async (req, res) => {
  const token = req.cookies?.refresh_token; // รับค่า refresh token จากคุกกี้
  if (token) {
    const tokenHash = sha256(token); // แฮช refresh token
    await query(`DELETE FROM refresh_sessions WHERE token_hash = $1`, [tokenHash]); // ลบ refresh session ที่ตรงกับ token
  }
  clearRefreshCookie(res); // ลบคุกกี้ refresh token
  res.json({ ok: true }); // ส่งคำตอบว่าออกจากระบบสำเร็จ
});

export default router; // ส่งออก router สำหรับใช้งานในส่วนอื่น ๆ
