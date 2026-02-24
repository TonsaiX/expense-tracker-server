import jwt from "jsonwebtoken"; // นำเข้าโมดูล jsonwebtoken สำหรับการสร้างและตรวจสอบ JSON Web Token (JWT)
import crypto from "node:crypto"; // นำเข้าโมดูล crypto สำหรับการแฮชข้อความด้วยอัลกอริธึม sha256

const ACCESS_SECRET = process.env.JWT_ACCESS_SECRET; // ค่าความลับสำหรับการเซ็นชื่อ Access Token
const REFRESH_SECRET = process.env.JWT_REFRESH_SECRET; // ค่าความลับสำหรับการเซ็นชื่อ Refresh Token
const ACCESS_TTL = process.env.ACCESS_TOKEN_TTL || "15m"; // เวลาใช้งาน (TTL) สำหรับ Access Token (ค่าดีฟอลต์ 15 นาที)
const REFRESH_TTL = process.env.REFRESH_TOKEN_TTL || "7d"; // เวลาใช้งาน (TTL) สำหรับ Refresh Token (ค่าดีฟอลต์ 7 วัน)

if (!ACCESS_SECRET || !REFRESH_SECRET) { // ตรวจสอบว่ามี JWT secrets ใน .env หรือไม่
  console.error("Missing JWT secrets in .env"); // แสดงข้อผิดพลาดหากไม่มี JWT secrets
  process.exit(1); // ออกจากโปรแกรม
}

export function signAccessToken(user) { // ฟังก์ชันสำหรับการสร้าง Access Token
  return jwt.sign( // สร้าง JWT ที่มีข้อมูล payload และใช้ ACCESS_SECRET ในการเซ็นชื่อ
    { sub: user.id, email: user.email, name: user.name }, // ข้อมูล payload ที่จะใส่ใน token
    ACCESS_SECRET, // ค่าความลับสำหรับการเซ็นชื่อ
    { expiresIn: ACCESS_TTL } // กำหนดเวลาในการหมดอายุของ token
  );
}

export function signRefreshToken(session) { // ฟังก์ชันสำหรับการสร้าง Refresh Token
  return jwt.sign( // สร้าง JWT ที่มีข้อมูล session และใช้ REFRESH_SECRET ในการเซ็นชื่อ
    { sid: session.id, sub: session.user_id }, // ข้อมูล payload ของ refresh token
    REFRESH_SECRET, // ค่าความลับสำหรับการเซ็นชื่อ
    { expiresIn: REFRESH_TTL } // กำหนดเวลาในการหมดอายุของ refresh token
  );
}

export function verifyAccessToken(token) { // ฟังก์ชันสำหรับการตรวจสอบความถูกต้องของ Access Token
  return jwt.verify(token, ACCESS_SECRET); // ตรวจสอบ token โดยใช้ ACCESS_SECRET
}

export function verifyRefreshToken(token) { // ฟังก์ชันสำหรับการตรวจสอบความถูกต้องของ Refresh Token
  return jwt.verify(token, REFRESH_SECRET); // ตรวจสอบ token โดยใช้ REFRESH_SECRET
}

export function sha256(text) { // ฟังก์ชันสำหรับการแฮชข้อความด้วย SHA-256
  return crypto.createHash("sha256").update(text).digest("hex"); // ใช้ SHA-256 ในการแฮชข้อความ
}

export function cookieOptions() { // ฟังก์ชันสำหรับการกำหนดค่า cookie
  const rawSameSite = String(process.env.COOKIE_SAMESITE || "lax").toLowerCase(); // ดึงค่า sameSite จาก environment variable หรือใช้ "lax" เป็นค่าเริ่มต้น
  const sameSite = 
    rawSameSite === "none" ? "none" :
    rawSameSite === "strict" ? "strict" :
    "lax"; // กำหนดค่าของ sameSite ตามที่ตั้งใน .env หรือใช้ "lax" เป็นค่าเริ่มต้น

  const secureEnv = String(process.env.COOKIE_SECURE || "false") === "true"; // ดึงค่า secure จาก environment variable หรือใช้ "false" ถ้าไม่มีการตั้งค่า
  const secure = sameSite === "none" ? true : secureEnv; // หาก sameSite เป็น "none" ให้ตั้งค่า secure เป็น true

  return {
    httpOnly: true, // ตั้งค่า cookie ให้เป็น httpOnly เพื่อป้องกันการเข้าถึงจาก JavaScript
    secure: true, // ตั้งค่า secure ขึ้นอยู่กับ sameSite และ environment variable
    sameSite: "none", // ตั้งค่า sameSite ตามที่กำหนด
    path: "/" // ตั้งค่า path ที่ cookie จะใช้ได้
  };
}
