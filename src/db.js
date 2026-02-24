import pg from "pg"; // นำเข้าโมดูล pg เพื่อใช้ในการเชื่อมต่อกับฐานข้อมูล PostgreSQL
import dotenv from "dotenv"; // นำเข้า dotenv เพื่อโหลด environment variables จากไฟล์ .env
dotenv.config(); // โหลดค่าตัวแปรจากไฟล์ .env

const { Pool } = pg; // สกัด Pool จาก pg ซึ่งใช้ในการจัดการการเชื่อมต่อกับฐานข้อมูล

// ตรวจสอบว่า DATABASE_URL ถูกกำหนดในไฟล์ .env หรือไม่
if (!process.env.DATABASE_URL) {
  console.error("Missing DATABASE_URL in .env"); // หากไม่มี DATABASE_URL ให้แสดงข้อความข้อผิดพลาด
  process.exit(1); // ออกจากโปรแกรม
}

// สร้างตัวเชื่อมต่อฐานข้อมูล PostgreSQL โดยใช้ Pool และค่าจาก DATABASE_URL
export const pool = new Pool({
  connectionString: process.env.DATABASE_URL // ใช้ DATABASE_URL ในการเชื่อมต่อกับฐานข้อมูล
});

// ฟังก์ชัน query สำหรับการส่งคำสั่ง SQL ไปยังฐานข้อมูล
export async function query(text, params) {
  const res = await pool.query(text, params); // ส่งคำสั่ง SQL และพารามิเตอร์ไปยังฐานข้อมูล
  return res; // ส่งผลลัพธ์ที่ได้จากการ query กลับ
}
