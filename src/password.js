import crypto from "node:crypto"; // นำเข้าโมดูล crypto เพื่อใช้ฟังก์ชันเข้ารหัสและการจัดการคีย์

// ฟังก์ชันสำหรับการเข้ารหัสรหัสผ่าน (Hashing password)
export function hashPassword(password) {
  // สร้าง salt แบบสุ่มที่มีความยาว 16 ไบต์
  const salt = crypto.randomBytes(16).toString("hex");

  // ใช้ฟังก์ชัน scryptSync ในการแปลงรหัสผ่านโดยใช้ salt เพื่อให้ได้ค่า hashed password ที่มีความยาว 64 ไบต์
  const derivedKey = crypto.scryptSync(password, salt, 64).toString("hex");

  // ส่งกลับผลลัพธ์ในรูปแบบ "salt:hashedPassword"
  return `${salt}:${derivedKey}`;
}

// ฟังก์ชันสำหรับตรวจสอบรหัสผ่านที่กรอกกับรหัสผ่านที่ถูกจัดเก็บ (Verify password)
export function verifyPassword(password, stored) {
  // แยก salt และ hashed password จาก stored string
  const [salt, key] = String(stored || "").split(":");

  // ตรวจสอบว่า salt หรือ key ไม่เป็นค่าว่าง
  if (!salt || !key) return false;

  // ใช้ฟังก์ชัน scryptSync เพื่อแปลงรหัสผ่านที่กรอกและ salt ที่เก็บไว้ เพื่อให้ได้ hashed password
  const derivedKey = crypto.scryptSync(password, salt, 64).toString("hex");

  // เปรียบเทียบ hashed password ที่ได้รับจากการกรอกกับที่เก็บไว้ โดยใช้ timingSafeEqual เพื่อหลีกเลี่ยงการโจมตีแบบ timing attacks
  return crypto.timingSafeEqual(Buffer.from(key, "hex"), Buffer.from(derivedKey, "hex"));
}
