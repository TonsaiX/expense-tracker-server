import { verifyAccessToken } from "../auth.js"; // นำเข้าฟังก์ชัน verifyAccessToken สำหรับตรวจสอบความถูกต้องของ Access Token

// ฟังก์ชัน middleware สำหรับการตรวจสอบการยืนยันตัวตนของผู้ใช้
export function requireAuth(req, res, next) {
  const hdr = req.headers.authorization || ""; // ดึงค่า Authorization header จาก request
  const token = hdr.startsWith("Bearer ") ? hdr.slice(7) : ""; // ตรวจสอบว่า token มีรูปแบบ "Bearer <token>" และตัด "Bearer " ออก

  if (!token) return res.status(401).json({ message: "Unauthorized" }); // หากไม่พบ token ให้ส่ง error 401 (Unauthorized)

  try {
    const payload = verifyAccessToken(token); // ตรวจสอบความถูกต้องของ token โดยใช้ verifyAccessToken
    req.user = { // หาก token ถูกต้องให้เพิ่มข้อมูลผู้ใช้ลงใน req.user
      id: payload.sub, // user ID จาก payload
      email: payload.email, // user email จาก payload
      name: payload.name // user name จาก payload
    };
    next(); // ส่งต่อให้กับ middleware ถัดไป
  } catch {
    return res.status(401).json({ message: "Unauthorized" }); // หาก token ไม่ถูกต้อง ส่ง error 401 (Unauthorized)
  }
}
