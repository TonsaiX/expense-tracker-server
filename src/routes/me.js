import express from "express"; // นำเข้า express เพื่อสร้างแอปพลิเคชันและจัดการ routing
import { requireAuth } from "../middleware/authMiddleware.js"; // นำเข้ามิดเดิลแวร์สำหรับการตรวจสอบการยืนยันตัวตน

const router = express.Router(); // สร้าง instance ของ express.Router() สำหรับจัดการ routing

// GET /api/me (protected) - ใช้สำหรับดึงข้อมูลผู้ใช้ที่เข้าสู่ระบบแล้ว
router.get("/", requireAuth, async (req, res) => {
  // หากผ่านการตรวจสอบการยืนยันตัวตนแล้ว (requireAuth), ส่งข้อมูลผู้ใช้กลับ
  res.json({
    id: req.user.id, // ส่ง ID ของผู้ใช้
    name: req.user.name, // ส่งชื่อของผู้ใช้
    email: req.user.email // ส่งอีเมลของผู้ใช้
  });
});

export default router; // ส่งออก router สำหรับใช้งานในส่วนอื่น ๆ
