import express from "express";
import { z } from "zod";
import { query } from "../db.js";
import { requireAuth } from "../middleware/authMiddleware.js";

const router = express.Router();
router.use(requireAuth);

function monthRange(yyyyMm) {
  const [y, m] = yyyyMm.split("-").map((v) => Number(v));
  const start = new Date(Date.UTC(y, m - 1, 1));
  const end = new Date(Date.UTC(y, m, 1)); // next month start (exclusive)
  return { start, end };
}

// GET /api/dashboard/summary?month=YYYY-MM  (legacy monthly)
router.get("/summary", async (req, res) => {
  const schema = z.object({
    month: z.string().regex(/^\d{4}-\d{2}$/).optional()
  });
  const parsed = schema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ message: "Invalid query" });

  const month = parsed.data.month ?? new Date().toISOString().slice(0, 7);
  const { start, end } = monthRange(month);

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
    [req.user.id, start.toISOString().slice(0, 10), end.toISOString().slice(0, 10)]
  );

  const income = Number(r.rows[0].income_total);
  const expense = Number(r.rows[0].expense_total);

  res.json({
    month,
    incomeTotal: income,
    expenseTotal: expense,
    netMonthly: income - expense
  });
});

// ✅ NEW: GET /api/dashboard/summary-range?start=YYYY-MM-DD&end=YYYY-MM-DD  (end exclusive)
router.get("/summary-range", async (req, res) => {
  const schema = z.object({
    start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
  });
  const parsed = schema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ message: "Invalid query" });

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
    [req.user.id, start, end]
  );

  const income = Number(r.rows[0].income_total);
  const expense = Number(r.rows[0].expense_total);

  res.json({
    start,
    end,
    incomeTotal: income,
    expenseTotal: expense,
    net: income - expense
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
    [req.user.id]
  );

  res.json({ netAllTime: Number(r.rows[0].net_all_time) });
});

// GET /api/dashboard/calendar?start=YYYY-MM-DD&end=YYYY-MM-DD  (end exclusive)
router.get("/calendar", async (req, res) => {
  const schema = z.object({
    start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
  });

  const parsed = schema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ message: "Invalid query" });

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
    [req.user.id, start, end]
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
    days: Array.from(map.entries()).map(([date, items]) => ({ date, items }))
  });
});

// ✅ NEW: GET /api/dashboard/series?start=YYYY-MM-DD&end=YYYY-MM-DD&bucket=day|month
// - bucket=day   -> group by occurred_on (for monthly view)
// - bucket=month -> group by month (for yearly view)
// ✅ NEW: GET /api/dashboard/series?start=YYYY-MM-DD&end=YYYY-MM-DD&bucket=day|month
router.get("/series", async (req, res) => {
  const schema = z.object({
    start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    bucket: z.enum(["day", "month"])
  });

  const parsed = schema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ message: "Invalid query" });

  const { start, end, bucket } = parsed.data;

  if (bucket === "day") {
    // ✅ return YYYY-MM-DD as string (no timezone shift)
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
      [req.user.id, start, end]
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

  // bucket === "month"
  // ✅ return YYYY-MM as string (no timezone shift)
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
    [req.user.id, start, end]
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


export default router;
