import express from "express"; // นำเข้า express เพื่อสร้างแอปพลิเคชันและจัดการ routing
import { z } from "zod"; // นำเข้า zod สำหรับการตรวจสอบและแปลงข้อมูล
import { query } from "../db.js"; // นำเข้าฟังก์ชัน query สำหรับเชื่อมต่อฐานข้อมูล
import { requireAuth } from "../middleware/authMiddleware.js"; // นำเข้ามิดเดิลแวร์สำหรับการตรวจสอบการยืนยันตัวตน

const router = express.Router(); // สร้าง instance ของ express.Router() สำหรับจัดการ routing
router.use(requireAuth); // ใช้มิดเดิลแวร์ requireAuth ในทุกเส้นทางของ router นี้

// Schema สำหรับการสร้างธุรกรรมใหม่
const createSchema = z.object({
  type: z.enum(["income", "expense"]), // ประเภทของธุรกรรม (รายได้/รายจ่าย)
  amount: z.number().positive().max(999999999), // จำนวนเงินที่ทำธุรกรรม
  category: z.string().trim().min(1).max(60), // หมวดหมู่ของธุรกรรม
  note: z.string().trim().max(200).optional().nullable(), // บันทึกข้อความเพิ่มเติม (ไม่บังคับ)
  occurredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) // วันที่ของธุรกรรมในรูปแบบ yyyy-mm-dd
});

// POST /api/transactions สำหรับสร้างธุรกรรมใหม่
router.post("/", async (req, res) => {
  const parsed = createSchema.safeParse(req.body); // ตรวจสอบข้อมูลที่ส่งมาว่าถูกต้องตาม schema หรือไม่
  if (!parsed.success) {
    return res.status(400).json({ message: "Invalid payload", issues: parsed.error.issues });
  }

  const { type, amount, category, note, occurredOn } = parsed.data;

  // สร้างธุรกรรมใหม่ในฐานข้อมูล
  const r = await query(
    `
    INSERT INTO transactions (user_id, type, amount, category, note, occurred_on)
    VALUES ($1, $2, $3::numeric(14,2), $4, $5, $6::date)
    RETURNING id, type, amount, category, note, occurred_on
    `,
    [req.user.id, type, amount, category, note ?? null, occurredOn]
  );

  const row = r.rows[0];
  res.status(201).json({
    id: row.id,
    type: row.type,
    amount: Number(row.amount),
    category: row.category,
    note: row.note ?? "",
    occurredOn: row.occurred_on.toISOString().slice(0, 10) // ส่งข้อมูลธุรกรรมที่สร้างใหม่กลับ
  });
});

// GET /api/transactions?start&end&type&q สำหรับดึงข้อมูลธุรกรรม
router.get("/", async (req, res) => {
  const schema = z.object({
    start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), // ตรวจสอบวันที่เริ่มต้น
    end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), // ตรวจสอบวันที่สิ้นสุด
    type: z.enum(["income", "expense"]).optional(), // ประเภทของธุรกรรม
    q: z.string().max(120).optional() // คำค้นหาหมวดหมู่หรือบันทึก
  });

  const parsed = schema.safeParse(req.query); // ตรวจสอบ query parameter
  if (!parsed.success) return res.status(400).json({ message: "Invalid query" }); // ส่ง error 400 หาก query ไม่ถูกต้อง

  const { start, end, type, q } = parsed.data;

  const params = [req.user.id]; // ตัวแปรสำหรับใช้ใน query
  let where = "WHERE user_id = $1"; // คำสั่ง where พื้นฐาน

  // เพิ่มเงื่อนไขเพิ่มเติมถ้ามี
  if (type) {
    params.push(type);
    where += ` AND type = $${params.length}`;
  }
  if (start) {
    params.push(start);
    where += ` AND occurred_on >= $${params.length}::date`;
  }
  if (end) {
    params.push(end);
    where += ` AND occurred_on < $${params.length}::date`;
  }
  if (q && q.trim()) {
    params.push(`%${q.trim()}%`);
    where += ` AND (category ILIKE $${params.length} OR COALESCE(note,'') ILIKE $${params.length})`;
  }

  // ดึงข้อมูลธุรกรรมจากฐานข้อมูลตามเงื่อนไข
  const r = await query(
    `
    SELECT id, type, amount, category, note, occurred_on, created_at
    FROM transactions
    ${where}
    ORDER BY occurred_on DESC, created_at DESC
    LIMIT 500
    `,
    params
  );

  res.json({
    items: r.rows.map((row) => ({
      id: row.id,
      type: row.type,
      amount: Number(row.amount),
      category: row.category,
      note: row.note ?? "",
      occurredOn: row.occurred_on.toISOString().slice(0, 10),
      createdAt: row.created_at
    }))
  });
});

// DELETE /api/transactions/:id สำหรับลบธุรกรรม
router.delete("/:id", async (req, res) => {
  const id = String(req.params.id || "");
  if (!id) return res.status(400).json({ message: "Missing id" }); // ส่ง error หากไม่พบ id

  // ลบธุรกรรมจากฐานข้อมูล
  const r = await query(
    `
    DELETE FROM transactions
    WHERE id = $1 AND user_id = $2
    RETURNING id
    `,
    [id, req.user.id]
  );

  if (!r.rows[0]) return res.status(404).json({ message: "Not found" }); // ส่ง error หากไม่พบธุรกรรมที่ต้องการลบ
  res.json({ ok: true }); // ส่งข้อความยืนยันการลบธุรกรรมสำเร็จ
});

export default router; // ส่งออก router สำหรับใช้งานในส่วนอื่น ๆ
