import express from "express"; // นำเข้า express เพื่อสร้างเว็ป
import cors from "cors"; // นำเข้า cors เพื่อจัดการการเข้าถึงจากโดเมนอื่น
import helmet from "helmet"; // นำเข้า helmet เพื่อเพิ่มความปลอดภัยให้กับ HTTP headers
import cookieParser from "cookie-parser"; // นำเข้า cookie-parser เพื่ออ่าน cookies
import dotenv from "dotenv"; // นำเข้า dotenv เพื่อจัดการกับ environment variables

import authRouter from "./routes/auth.js"; // นำเข้า router สำหรับการจัดการ authentication
import meRouter from "./routes/me.js"; // นำเข้า router สำหรับการจัดการข้อมูลของผู้ใช้
import accountRouter from "./routes/account.js"; // นำเข้า router สำหรับการจัดการบัญชีผู้ใช้
import dashboardRouter from "./routes/dashboard.js"; // นำเข้า router สำหรับแสดงข้อมูล dashboard
import transactionsRouter from "./routes/transactions.js"; // นำเข้า router สำหรับจัดการธุรกรรม
import insightsRouter from "./routes/insights.js"; // นำเข้า router สำหรับการวิเคราะห์ข้อมูล
import budgetsRouter from "./routes/budgets.js"; // นำเข้า router สำหรับจัดการงบประมาณ

dotenv.config(); // โหลด environment variables จากไฟล์ .env

const app = express(); // สร้างอินสแตนซ์ของแอป Express

const PORT = Number(process.env.PORT || 8080); // ตั้งค่าพอร์ตจาก environment variable หรือค่าเริ่มต้นที่ 8080
const CORS_ORIGIN = process.env.CORS_ORIGIN || "http://localhost:5173"; // กำหนด CORS origin

app.set("trust proxy", 1); // ✅ สำคัญมากบน Railway/Proxy เพื่อให้การตรวจสอบ IP จาก proxy ใช้ได้

app.use(helmet()); // ใช้ helmet เพื่อเพิ่มความปลอดภัยให้กับ HTTP headers
app.use(express.json()); // ใช้ express.json เพื่อให้สามารถ parse JSON requests ได้
app.use(cookieParser()); // ใช้ cookie-parser เพื่อให้สามารถอ่าน cookies ได้

const allowedOrigins = CORS_ORIGIN;

app.use(
  cors({
    origin: function (origin, cb) {
      // allow tools / server-to-server / postman (ไม่มี origin)
      if (!origin) return cb(null, true);

      if (allowedOrigins.includes(origin)) return cb(null, true);
      return cb(new Error("Not allowed by CORS"));
    },
    credentials: true, // ✅ สำคัญมาก
  })
);

// กำหนด route สำหรับเช็คว่าทำงานหรือปล่าว
app.get("/health", (_req, res) => res.json({ ok: true }));

// กำหนด routes สำหรับแต่ละส่วนของ API
app.use("/api/auth", authRouter); // การจัดการ authentication
app.use("/api/me", meRouter); // การจัดการข้อมูลของผู้ใช้
app.use("/api/account", accountRouter); // การจัดการบัญชีผู้ใช้
app.use("/api/dashboard", dashboardRouter); // การแสดงข้อมูล dashboard
app.use("/api/transactions", transactionsRouter); // การจัดการธุรกรรม
app.use("/api/insights", insightsRouter); // การวิเคราะห์ข้อมูล
app.use("/api/budgets", budgetsRouter); // การจัดการงบประมาณ

// Middleware สำหรับจับ error และส่ง response กลับ
app.use((err, _req, res, _next) => {
  console.error(err); // แสดง error ใน console
  res.status(500).json({ message: "Internal server error" }); // ส่ง response เป็น error 500
});

// เริ่มต้นเซิร์ฟเวอร์ที่พอร์ตที่กำหนด
app.listen(PORT, () => console.log(`✅ Server listening on ${PORT}`));
