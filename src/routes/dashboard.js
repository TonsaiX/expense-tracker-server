import express from "express"; // นำเข้า express เพื่อสร้างแอปพลิเคชันและจัดการ routing
import { z } from "zod"; // นำเข้า zod สำหรับการตรวจสอบและแปลงข้อมูล
import { query } from "../db.js"; // นำเข้าฟังก์ชัน query สำหรับเชื่อมต่อฐานข้อมูล
import { requireAuth } from "../middleware/authMiddleware.js"; // นำเข้ามิดเดิลแวร์สำหรับการตรวจสอบการยืนยันตัวตน

const router = express.Router(); // สร้าง instance ของ express.Router() สำหรับจัดการ routing
router.use(requireAuth); // ใช้มิดเดิลแวร์ requireAuth ในทุกเส้นทางของ router นี้

// ฟังก์ชัน monthRange ใช้ในการคำนวณวันเริ่มต้นและวันสิ้นสุดของเดือนจากค่า yyyy-mm
function monthRange(yyyyMm) {
  const [y, m] = yyyyMm.split("-").map((v) => Number(v)); // แยกปีและเดือนจาก input yyyy-mm
  const start = new Date(Date.UTC(y, m - 1, 1)); // วันที่ 1 ของเดือน
  const end = new Date(Date.UTC(y, m, 1)); // วันที่ 1 ของเดือนถัดไป
  return { start, end }; // คืนค่าช่วงเริ่มต้นและสิ้นสุดของเดือน
}

// GET /api/dashboard/summary?month=YYYY-MM  (legacy monthly)
router.get("/summary", async (req, res) => {
  const schema = z.object({
    month: z.string().regex(/^\d{4}-\d{2}$/).optional() // ตรวจสอบ query parameter ว่าเป็นปี-เดือนที่ถูกต้องหรือไม่
  });
  const parsed = schema.safeParse(req.query); // ตรวจสอบว่า query ถูกต้องหรือไม่
  if (!parsed.success) return res.status(400).json({ message: "Invalid query" }); // ส่ง error 400 หาก query ไม่ถูกต้อง

  const month = parsed.data.month ?? new Date().toISOString().slice(0, 7); // หากไม่มี month ให้ใช้เดือนปัจจุบัน
  const { start, end } = monthRange(month); // คำนวณวันเริ่มต้นและสิ้นสุดของเดือน

  const r = await query(
    `
    SELECT
      COALESCE(SUM(CASE WHEN type='income' THEN amount ELSE 0 END), 0)::numeric(14,2) AS income_total,
      COALESCE(SUM(CASE WHEN type='expense' THEN amount ELSE 0 END), 0)::numeric(14,2) AS expense_total
    FROM transactions
    WHERE user_id = $1
      AND occurred_on >= $2::date
      AND occurred_on <  $3::date
    `,
    [req.user.id, start.toISOString().slice(0, 10), end.toISOString().slice(0, 10)] // ดึงข้อมูลงบประมาณจากฐานข้อมูล
  );

  const income = Number(r.rows[0].income_total);
  const expense = Number(r.rows[0].expense_total);

  res.json({
    month,
    incomeTotal: income, // ส่งข้อมูลรายได้
    expenseTotal: expense, // ส่งข้อมูลการใช้จ่าย
    netMonthly: income - expense // ส่งข้อมูลผลต่างระหว่างรายได้และการใช้จ่าย
  });
});

// ✅ NEW: GET /api/dashboard/summary-range?start=YYYY-MM-DD&end=YYYY-MM-DD  (end exclusive)
router.get("/summary-range", async (req, res) => {
  const schema = z.object({
    start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), // ตรวจสอบว่า start date เป็นรูปแบบที่ถูกต้อง
    end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) // ตรวจสอบว่า end date เป็นรูปแบบที่ถูกต้อง
  });
  const parsed = schema.safeParse(req.query); // ตรวจสอบ query parameter
  if (!parsed.success) return res.status(400).json({ message: "Invalid query" }); // ส่ง error 400 หาก query ไม่ถูกต้อง

  const { start, end } = parsed.data;

  const r = await query(
    `
    SELECT
      COALESCE(SUM(CASE WHEN type='income' THEN amount ELSE 0 END), 0)::numeric(14,2) AS income_total,
      COALESCE(SUM(CASE WHEN type='expense' THEN amount ELSE 0 END), 0)::numeric(14,2) AS expense_total
    FROM transactions
    WHERE user_id = $1
      AND occurred_on >= $2::date
      AND occurred_on <  $3::date
    `,
    [req.user.id, start, end] // ดึงข้อมูลจากฐานข้อมูลในช่วงวันที่ที่กำหนด
  );

  const income = Number(r.rows[0].income_total);
  const expense = Number(r.rows[0].expense_total);

  res.json({
    start,
    end,
    incomeTotal: income, // ส่งข้อมูลรายได้
    expenseTotal: expense, // ส่งข้อมูลการใช้จ่าย
    net: income - expense // ส่งข้อมูลผลต่างระหว่างรายได้และการใช้จ่าย
  });
});

// GET /api/dashboard/balance  (all-time net)
router.get("/balance", async (req, res) => {
  const r = await query(
    `
    SELECT
      COALESCE(SUM(CASE WHEN type='income' THEN amount ELSE -amount END), 0)::numeric(14,2) AS net_all_time
    FROM transactions
    WHERE user_id = $1
    `,
    [req.user.id] // คำนวณผลต่างระหว่างรายได้และการใช้จ่ายตลอดเวลา
  );

  res.json({ netAllTime: Number(r.rows[0].net_all_time) }); // ส่งผลลัพธ์ทั้งหมด
});

// GET /api/dashboard/calendar?start=YYYY-MM-DD&end=YYYY-MM-DD  (end exclusive)
router.get("/calendar", async (req, res) => {
  const schema = z.object({
    start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), // ตรวจสอบ start date
    end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) // ตรวจสอบ end date
  });

  const parsed = schema.safeParse(req.query); // ตรวจสอบ query parameter
  if (!parsed.success) return res.status(400).json({ message: "Invalid query" }); // ส่ง error 400 หาก query ไม่ถูกต้อง

  const { start, end } = parsed.data;

  const r = await query(
    `
    SELECT id, type, amount, category, note, occurred_on, created_at
    FROM transactions
    WHERE user_id = $1
      AND occurred_on >= $2::date
      AND occurred_on <  $3::date
    ORDER BY occurred_on ASC, created_at ASC
    `,
    [req.user.id, start, end] // ดึงข้อมูลการทำธุรกรรมในช่วงวันที่ที่กำหนด
  );

  const map = new Map();
  for (const row of r.rows) {
    const day = row.occurred_on.toISOString().slice(0, 10);
    if (!map.has(day)) map.set(day, []);
    map.get(day).push({
      id: row.id,
      type: row.type,
      amount: Number(row.amount),
      category: row.category,
      note: row.note ?? "",
      occurredOn: day
    });
  }

  res.json({
    start,
    end,
    days: Array.from(map.entries()).map(([date, items]) => ({ date, items })) // จัดกลุ่มข้อมูลตามวัน
  });
});

// ✅ NEW: GET /api/dashboard/series?start=YYYY-MM-DD&end=YYYY-MM-DD&bucket=day|month
// - bucket=day   -> group by occurred_on (for monthly view)
// - bucket=month -> group by month (for yearly view)
router.get("/series", async (req, res) => {
  const schema = z.object({
    start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), // ตรวจสอบ start date
    end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), // ตรวจสอบ end date
    bucket: z.enum(["day", "month"]) // ตรวจสอบ bucket ว่าจะเป็น day หรือ month
  });

  const parsed = schema.safeParse(req.query); // ตรวจสอบ query parameter
  if (!parsed.success) return res.status(400).json({ message: "Invalid query" }); // ส่ง error 400 หาก query ไม่ถูกต้อง

  const { start, end, bucket } = parsed.data;

  if (bucket === "day") {
    // หาก bucket เป็น "day" ให้แสดงผลตามวัน
    const r = await query(
      `
      SELECT
        to_char(occurred_on, 'YYYY-MM-DD') AS key,
        COALESCE(SUM(CASE WHEN type='income' THEN amount ELSE 0 END), 0)::numeric(14,2) AS income,
        COALESCE(SUM(CASE WHEN type='expense' THEN amount ELSE 0 END), 0)::numeric(14,2) AS expense
      FROM transactions
      WHERE user_id = $1
        AND occurred_on >= $2::date
        AND occurred_on <  $3::date
      GROUP BY key
      ORDER BY key ASC
      `,
      [req.user.id, start, end] // ดึงข้อมูลการทำธุรกรรมตามวัน
    );

    return res.json({
      start,
      end,
      bucket,
      items: r.rows.map((row) => ({
        date: row.key, // YYYY-MM-DD
        income: Number(row.income),
        expense: Number(row.expense)
      }))
    });
  }

  // หาก bucket เป็น "month" ให้แสดงผลตามเดือน
  const r = await query(
    `
    SELECT
      to_char(date_trunc('month', occurred_on), 'YYYY-MM') AS key,
      COALESCE(SUM(CASE WHEN type='income' THEN amount ELSE 0 END), 0)::numeric(14,2) AS income,
      COALESCE(SUM(CASE WHEN type='expense' THEN amount ELSE 0 END), 0)::numeric(14,2) AS expense
    FROM transactions
    WHERE user_id = $1
      AND occurred_on >= $2::date
      AND occurred_on <  $3::date
    GROUP BY key
    ORDER BY key ASC
    `,
    [req.user.id, start, end] // ดึงข้อมูลการทำธุรกรรมตามเดือน
  );

  return res.json({
    start,
    end,
    bucket,
    items: r.rows.map((row) => ({
      month: row.key, // YYYY-MM
      income: Number(row.income),
      expense: Number(row.expense)
    }))
  });
});

export default router; // ส่งออก router สำหรับใช้งานในส่วนอื่น ๆ
