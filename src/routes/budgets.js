import express from "express";
import { z } from "zod";
import { query } from "../db.js";
import { requireAuth } from "../middleware/authMiddleware.js";

const router = express.Router();
router.use(requireAuth);

function monthRange(yyyyMm) {
  const [y, m] = yyyyMm.split("-").map(Number);
  const start = new Date(Date.UTC(y, m - 1, 1));
  const end = new Date(Date.UTC(y, m, 1));
  return { start, end };
}

// GET /api/budgets?month=YYYY-MM  -> get budget for month (or null)
router.get("/", async (req, res) => {
  const schema = z.object({
    month: z.string().regex(/^\d{4}-\d{2}$/).optional()
  });
  const parsed = schema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ message: "Invalid query" });

  const month = parsed.data.month ?? new Date().toISOString().slice(0, 7);

  const r = await query(
    `SELECT id, month_key, amount, updated_at FROM budgets WHERE user_id = $1 AND month_key = $2`,
    [req.user.id, month]
  );

  res.json({
    month,
    budget: r.rows[0]
      ? { id: r.rows[0].id, monthKey: r.rows[0].month_key, amount: Number(r.rows[0].amount), updatedAt: r.rows[0].updated_at }
      : null
  });
});

// PUT /api/budgets?month=YYYY-MM  body: { amount }
router.put("/", async (req, res) => {
  const qSchema = z.object({
    month: z.string().regex(/^\d{4}-\d{2}$/).optional()
  });
  const bSchema = z.object({
    amount: z.number().positive().max(999999999)
  });

  const qp = qSchema.safeParse(req.query);
  const bp = bSchema.safeParse(req.body);
  if (!qp.success) return res.status(400).json({ message: "Invalid query" });
  if (!bp.success) return res.status(400).json({ message: "Invalid payload", issues: bp.error.issues });

  const month = qp.data.month ?? new Date().toISOString().slice(0, 7);
  const amount = bp.data.amount;

  const r = await query(
    `
    INSERT INTO budgets (user_id, month_key, amount)
    VALUES ($1, $2, $3::numeric(14,2))
    ON CONFLICT (user_id, month_key)
    DO UPDATE SET amount = EXCLUDED.amount, updated_at = now()
    RETURNING id, month_key, amount, updated_at
    `,
    [req.user.id, month, amount]
  );

  const row = r.rows[0];
  res.json({
    budget: { id: row.id, monthKey: row.month_key, amount: Number(row.amount), updatedAt: row.updated_at }
  });
});

// GET /api/budgets/status?month=YYYY-MM  -> expense vs budget for alert
router.get("/status", async (req, res) => {
  const schema = z.object({
    month: z.string().regex(/^\d{4}-\d{2}$/).optional()
  });
  const parsed = schema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ message: "Invalid query" });

  const month = parsed.data.month ?? new Date().toISOString().slice(0, 7);
  const { start, end } = monthRange(month);

  const startISO = start.toISOString().slice(0, 10);
  const endISO = end.toISOString().slice(0, 10);

  const b = await query(
    `SELECT amount FROM budgets WHERE user_id = $1 AND month_key = $2`,
    [req.user.id, month]
  );
  const budgetAmount = b.rows[0] ? Number(b.rows[0].amount) : null;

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

  const exceeded = budgetAmount !== null ? expenseTotal > budgetAmount : false;
  const remaining = budgetAmount !== null ? (budgetAmount - expenseTotal) : null;
  const percentUsed = budgetAmount !== null && budgetAmount > 0 ? (expenseTotal / budgetAmount) : null;

  res.json({
    month,
    budgetAmount,
    expenseTotal,
    incomeTotal,
    remaining,
    percentUsed,
    exceeded
  });
});

export default router;
