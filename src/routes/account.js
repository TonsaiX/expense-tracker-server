import express from "express"; // นำเข้า express เพื่อสร้างแอปพลิเคชันและจัดการ routing
import { z } from "zod"; // นำเข้า zod สำหรับการตรวจสอบและแปลงข้อมูล
import { query } from "../db.js"; // นำเข้าฟังก์ชัน query สำหรับเชื่อมต่อฐานข้อมูล
import { requireAuth } from "../middleware/authMiddleware.js"; // นำเข้ามิดเดิลแวร์สำหรับการตรวจสอบการยืนยันตัวตน
import { verifyPassword, hashPassword } from "../password.js"; // นำเข้าฟังก์ชันตรวจสอบรหัสผ่านและแฮชรหัสผ่าน
import { sha256, signAccessToken, signRefreshToken } from "../auth.js"; // นำเข้าฟังก์ชันสำหรับการสร้าง token และแฮชข้อมูล

const router = express.Router(); // สร้าง instance ของ express.Router() สำหรับจัดการ routing
router.use(requireAuth); // ใช้มิดเดิลแวร์ requireAuth ในทุกเส้นทางของ router นี้

// ฟังก์ชัน cookieOptions สำหรับตั้งค่าคุกกี้ที่ส่งจากเซิร์ฟเวอร์
function cookieOptions() {
  const secure = String(process.env.COOKIE_SECURE || "false") === "true"; // ตรวจสอบค่า COOKIE_SECURE จาก environment variable
  const sameSite = process.env.COOKIE_SAMESITE || "lax"; // ตรวจสอบค่า COOKIE_SAMESITE จาก environment variable หรือใช้ "lax" เป็นค่าเริ่มต้น
  return {
    httpOnly: true, // ป้องกันการเข้าถึง cookie จาก JavaScript
    secure, // ตั้งค่าการใช้งาน cookie สำหรับโปรโตคอล HTTPS
    sameSite, // ตั้งค่า sameSite สำหรับการป้องกัน CSRF
    path: "/api/auth" // ตั้งค่า path ที่คุกกี้สามารถเข้าถึงได้
  };
}

// ฟังก์ชัน setRefreshCookie สำหรับการตั้งคุกกี้ refresh_token
function setRefreshCookie(res, token) {
  res.cookie("refresh_token", token, { ...cookieOptions(), maxAge: 7 * 24 * 60 * 60 * 1000 }); // ตั้งค่าคุกกี้ refresh_token ด้วยอายุ 7 วัน
}

// GET /api/account สำหรับดึงข้อมูลผู้ใช้
router.get("/", async (req, res) => {
  const r = await query(`SELECT id, name, email, created_at FROM users WHERE id = $1`, [req.user.id]);
  const u = r.rows[0];
  if (!u) return res.status(404).json({ message: "User not found" }); // หากไม่พบผู้ใช้ ส่ง error 404

  res.json({
    id: u.id,
    name: u.name,
    email: u.email,
    createdAt: u.created_at // ส่งข้อมูลผู้ใช้ในรูปแบบ JSON
  });
});

// PUT /api/account สำหรับการอัปเดตโปรไฟล์ผู้ใช้ (ชื่อและอีเมล)
router.put("/", async (req, res) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(60), // ตรวจสอบชื่อ
    email: z.string().trim().email().max(120) // ตรวจสอบอีเมล
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: "Invalid payload", issues: parsed.error.issues }); // หากข้อมูลไม่ถูกต้อง ส่ง error 400
  }

  const { name, email } = parsed.data;

  // ตรวจสอบว่าอีเมลนี้มีอยู่แล้วหรือไม่ (หากมีการเปลี่ยนอีเมล)
  const exists = await query(`SELECT id FROM users WHERE email = $1 AND id <> $2`, [email, req.user.id]);
  if (exists.rows[0]) return res.status(409).json({ message: "Email already in use" }); // หากอีเมลซ้ำ ส่ง error 409

  const r = await query(
    `UPDATE users SET name = $1, email = $2 WHERE id = $3 RETURNING id, name, email`,
    [name, email, req.user.id]
  );

  res.json({ user: r.rows[0] }); // ส่งข้อมูลโปรไฟล์ที่อัปเดตแล้วกลับ
});

// POST /api/account/change-password สำหรับการเปลี่ยนรหัสผ่าน
router.post("/change-password", async (req, res) => {
  const schema = z.object({
    currentPassword: z.string().min(1).max(200), // ตรวจสอบรหัสผ่านปัจจุบัน
    newPassword: z.string().min(8).max(200) // ตรวจสอบรหัสผ่านใหม่
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: "Invalid payload", issues: parsed.error.issues }); // หากข้อมูลไม่ถูกต้อง ส่ง error 400
  }

  const { currentPassword, newPassword } = parsed.data;
  if (currentPassword === newPassword) {
    return res.status(400).json({ message: "New password must be different" }); // หากรหัสผ่านใหม่เหมือนเดิม ส่ง error 400
  }

  const r = await query(`SELECT id, name, email, password_hash FROM users WHERE id = $1`, [req.user.id]);
  const u = r.rows[0];
  if (!u) return res.status(404).json({ message: "User not found" }); // หากไม่พบผู้ใช้ ส่ง error 404

  const ok = verifyPassword(currentPassword, u.password_hash); // ตรวจสอบรหัสผ่านปัจจุบัน
  if (!ok) return res.status(401).json({ message: "Invalid current password" }); // หากรหัสผ่านไม่ถูกต้อง ส่ง error 401

  const newHash = hashPassword(newPassword); // แฮชรหัสผ่านใหม่
  await query(`UPDATE users SET password_hash = $1 WHERE id = $2`, [newHash, req.user.id]); // อัปเดตรหัสผ่านใหม่ในฐานข้อมูล

  await query(`DELETE FROM refresh_sessions WHERE user_id = $1`, [req.user.id]); // ลบ session refresh ทั้งหมดของผู้ใช้

  const tmp = await query(
    `INSERT INTO refresh_sessions (user_id, token_hash, expires_at)
     VALUES ($1, 'pending', now() + interval '7 days')
     RETURNING id, user_id`,
    [req.user.id]
  );
  const session = tmp.rows[0];

  const refreshToken = signRefreshToken(session); // สร้าง refresh token ใหม่
  await query(`UPDATE refresh_sessions SET token_hash = $1 WHERE id = $2`, [sha256(refreshToken), session.id]); // อัปเดต token hash ใหม่ในฐานข้อมูล

  const user = { id: u.id, name: u.name, email: u.email };
  const accessToken = signAccessToken(user); // สร้าง access token ใหม่
  setRefreshCookie(res, refreshToken); // ตั้งคุกกี้ refresh token

  res.json({ ok: true, accessToken, user }); // ส่งข้อมูลการตอบกลับที่มี access token และข้อมูลผู้ใช้
});

export default router; // ส่งออก router สำหรับใช้งานในส่วนอื่นๆ
