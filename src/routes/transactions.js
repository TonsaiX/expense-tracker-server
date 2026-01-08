import express from "express";
import { z } from "zod";
import { query } from "../db.js";
import { requireAuth } from "../middleware/authMiddleware.js";

const router = express.Router();

router.use(requireAuth);

const createSchema = z.object({
  type: z.enum(["income", "expense"]),
  amount: z.number().positive().max(999999999),
  category: z.string().trim().min(1).max(60),
  note: z.string().trim().max(200).optional().nullable(),
  occurredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
});

// POST /api/transactions
router.post("/", async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: "Invalid payload", issues: parsed.error.issues });
  }

  const { type, amount, category, note, occurredOn } = parsed.data;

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
    occurredOn: row.occurred_on.toISOString().slice(0, 10)
  });
});

// GET /api/transactions?start&end&type&q
router.get("/", async (req, res) => {
  const schema = z.object({
    start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    type: z.enum(["income", "expense"]).optional(),
    q: z.string().max(120).optional()
  });

  const parsed = schema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ message: "Invalid query" });

  const { start, end, type, q } = parsed.data;

  const params = [req.user.id];
  let where = "WHERE user_id = $1";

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

// DELETE /api/transactions/:id
router.delete("/:id", async (req, res) => {
  const id = String(req.params.id || "");
  if (!id) return res.status(400).json({ message: "Missing id" });

  const r = await query(
    `
    DELETE FROM transactions
    WHERE id = $1 AND user_id = $2
    RETURNING id
    `,
    [id, req.user.id]
  );

  if (!r.rows[0]) return res.status(404).json({ message: "Not found" });
  res.json({ ok: true });
});

export default router;
