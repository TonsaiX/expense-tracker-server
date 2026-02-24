import express from "express"; // นำเข้า express เพื่อสร้างแอปพลิเคชันและจัดการ routing
import { z } from "zod"; // นำเข้า zod สำหรับการตรวจสอบและแปลงข้อมูล
import { query } from "../db.js"; // นำเข้าฟังก์ชัน query สำหรับเชื่อมต่อฐานข้อมูล
import { requireAuth } from "../middleware/authMiddleware.js"; // นำเข้ามิดเดิลแวร์สำหรับการตรวจสอบการยืนยันตัวตน

const router = express.Router(); // สร้าง instance ของ express.Router() สำหรับจัดการ routing
router.use(requireAuth); // ใช้มิดเดิลแวร์ requireAuth ในทุกเส้นทางของ router นี้

// ฟังก์ชัน monthRange ใช้ในการคำนวณวันเริ่มต้นและวันสิ้นสุดของเดือนจากค่า yyyy-mm
function monthRange(yyyyMm) {
  const [y, m] = yyyyMm.split("-").map(Number); // แยกปีและเดือนจาก input yyyy-mm
  const start = new Date(Date.UTC(y, m - 1, 1)); // วันที่ 1 ของเดือน
  const end = new Date(Date.UTC(y, m, 1)); // วันที่ 1 ของเดือนถัดไป
  return { start, end }; // คืนค่าช่วงเริ่มต้นและสิ้นสุดของเดือน
}

// GET /api/budgets?month=YYYY-MM  -> get budget for month (or null)
router.get("/", async (req, res) => {
  const schema = z.object({
    month: z.string().regex(/^\d{4}-\d{2}$/).optional() // ตรวจสอบ query parameter ว่าเป็นปี-เดือนที่ถูกต้องหรือไม่
  });
  const parsed = schema.safeParse(req.query); // ตรวจสอบว่า query ถูกต้องหรือไม่
  if (!parsed.success) return res.status(400).json({ message: "Invalid query" }); // ส่ง error 400 หาก query ไม่ถูกต้อง

  const month = parsed.data.month ?? new Date().toISOString().slice(0, 7); // หากไม่มี month ให้ใช้เดือนปัจจุบัน

  const r = await query(
    `SELECT id, month_key, amount, updated_at FROM budgets WHERE user_id = $1 AND month_key = $2`,
    [req.user.id, month] // ดึงข้อมูลงบประมาณจากฐานข้อมูล
  );

  res.json({
    month,
    budget: r.rows[0]
      ? { id: r.rows[0].id, monthKey: r.rows[0].month_key, amount: Number(r.rows[0].amount), updatedAt: r.rows[0].updated_at }
      : null // หากพบข้อมูลงบประมาณในเดือนนั้น ๆ ก็ส่งกลับข้อมูลงบประมาณ
  });
});

// PUT /api/budgets?month=YYYY-MM  body: { amount }
router.put("/", async (req, res) => {
  const qSchema = z.object({
    month: z.string().regex(/^\d{4}-\d{2}$/).optional() // ตรวจสอบ query parameter ว่าเป็นปี-เดือนที่ถูกต้องหรือไม่
  });
  const bSchema = z.object({
    amount: z.number().positive().max(999999999) // ตรวจสอบว่าจำนวนงบประมาณเป็นจำนวนบวกและไม่เกิน 999,999,999
  });

  const qp = qSchema.safeParse(req.query); // ตรวจสอบ query parameter
  const bp = bSchema.safeParse(req.body); // ตรวจสอบข้อมูลใน body ของ request
  if (!qp.success) return res.status(400).json({ message: "Invalid query" }); // ส่ง error 400 หาก query ไม่ถูกต้อง
  if (!bp.success) return res.status(400).json({ message: "Invalid payload", issues: bp.error.issues }); // ส่ง error 400 หากข้อมูลใน body ไม่ถูกต้อง

  const month = qp.data.month ?? new Date().toISOString().slice(0, 7); // หากไม่มี month ให้ใช้เดือนปัจจุบัน
  const amount = bp.data.amount;

  const r = await query(
    `
    INSERT INTO budgets (user_id, month_key, amount)
    VALUES ($1, $2, $3::numeric(14,2))
    ON CONFLICT (user_id, month_key)
    DO UPDATE SET amount = EXCLUDED.amount, updated_at = now()
    RETURNING id, month_key, amount, updated_at
    `,
    [req.user.id, month, amount] // อัปเดตงบประมาณในฐานข้อมูล
  );

  const row = r.rows[0];
  res.json({
    budget: { id: row.id, monthKey: row.month_key, amount: Number(row.amount), updatedAt: row.updated_at }
  });
});

// GET /api/budgets/status?month=YYYY-MM  -> expense vs budget for alert
router.get("/status", async (req, res) => {
  const schema = z.object({
    month: z.string().regex(/^\d{4}-\d{2}$/).optional() // ตรวจสอบ query parameter ว่าเป็นปี-เดือนที่ถูกต้องหรือไม่
  });
  const parsed = schema.safeParse(req.query); // ตรวจสอบว่า query ถูกต้องหรือไม่
  if (!parsed.success) return res.status(400).json({ message: "Invalid query" }); // ส่ง error 400 หาก query ไม่ถูกต้อง

  const month = parsed.data.month ?? new Date().toISOString().slice(0, 7); // หากไม่มี month ให้ใช้เดือนปัจจุบัน
  const { start, end } = monthRange(month); // คำนวณวันเริ่มต้นและสิ้นสุดของเดือน

  const startISO = start.toISOString().slice(0, 10);
  const endISO = end.toISOString().slice(0, 10);

  // ดึงข้อมูลงบประมาณจากฐานข้อมูล
  const b = await query(
    `SELECT amount FROM budgets WHERE user_id = $1 AND month_key = $2`,
    [req.user.id, month]
  );
  const budgetAmount = b.rows[0] ? Number(b.rows[0].amount) : null;

  // ดึงข้อมูลการใช้จ่ายและรายได้จากฐานข้อมูล
  const t = await query(
    `
    SELECT
      COALESCE(SUM(CASE WHEN type='expense' THEN amount ELSE 0 END), 0)::numeric(14,2) AS expense_total,
      COALESCE(SUM(CASE WHEN type='income' THEN amount ELSE 0 END), 0)::numeric(14,2) AS income_total
    FROM transactions
    WHERE user_id = $1
      AND occurred_on >= $2::date
      AND occurred_on <  $3::date
    `,
    [req.user.id, startISO, endISO]
  );

  const expenseTotal = Number(t.rows[0].expense_total);
  const incomeTotal = Number(t.rows[0].income_total);

  const exceeded = budgetAmount !== null ? expenseTotal > budgetAmount : false; // ตรวจสอบว่าการใช้จ่ายเกินงบประมาณหรือไม่
  const remaining = budgetAmount !== null ? (budgetAmount - expenseTotal) : null; // คำนวณยอดงบประมาณที่เหลือ
  const percentUsed = budgetAmount !== null && budgetAmount > 0 ? (expenseTotal / budgetAmount) : null; // คำนวณเปอร์เซ็นต์การใช้งานงบประมาณ

  res.json({
    month,
    budgetAmount,
    expenseTotal,
    incomeTotal,
    remaining,
    percentUsed,
    exceeded
  }); // ส่งข้อมูลการใช้จ่ายและงบประมาณกลับ
});

export default router; // ส่งออก router สำหรับใช้งานในส่วนอื่น ๆ
