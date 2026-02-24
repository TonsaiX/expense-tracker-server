import express from "express"; // นำเข้า express เพื่อใช้ในการสร้างแอปพลิเคชันและจัดการ routing
import { z } from "zod"; // นำเข้า zod สำหรับการตรวจสอบและแปลงข้อมูล
import { query } from "../db.js"; // นำเข้าฟังก์ชัน query สำหรับเชื่อมต่อฐานข้อมูล
import { requireAuth } from "../middleware/authMiddleware.js"; // นำเข้ามิดเดิลแวร์สำหรับการตรวจสอบการยืนยันตัวตน

const router = express.Router(); // สร้าง instance ของ express.Router() สำหรับจัดการ routing
router.use(requireAuth); // ใช้มิดเดิลแวร์ requireAuth ในทุกเส้นทางของ router นี้

// ฟังก์ชัน monthRangeLocal ใช้ในการคำนวณวันเริ่มต้นและวันสิ้นสุดของเดือนจากค่า yyyy-mm
function monthRangeLocal(yyyyMm) {
  const [y, m] = yyyyMm.split("-").map((v) => Number(v)); // แยกปีและเดือนจาก input yyyy-mm
  const start = new Date(y, m - 1, 1); // วันที่ 1 ของเดือน
  const end = new Date(y, m, 1); // วันที่ 1 ของเดือนถัดไป (exclusive)
  return { start, end }; // คืนค่าช่วงเริ่มต้นและสิ้นสุดของเดือน
}

// ฟังก์ชัน isoDate ใช้ในการแปลงวันที่เป็นรูปแบบ ISO string (yyyy-mm-dd)
function isoDate(d) {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`; // คืนค่ารูปแบบวันที่เป็น ISO (yyyy-mm-dd)
}

// ฟังก์ชัน daysInMonthFromKey ใช้ในการคำนวณจำนวนวันในเดือนจากค่า yyyy-mm
function daysInMonthFromKey(yyyyMm) {
  const [y, m] = yyyyMm.split("-").map(Number);
  return new Date(y, m, 0).getDate(); // คืนค่าจำนวนวันในเดือน
}

// ฟังก์ชัน clamp ใช้ในการจำกัดค่าตัวเลขให้อยู่ในช่วงที่กำหนด
function clamp(n, a, b) {
  return Math.max(a, Math.min(b, n)); // คืนค่าตัวเลขที่อยู่ระหว่าง a และ b
}

/**
 * ✅ Budget-first verdict logic (hard rule)
 * 1) expenseToDate > budget => risk
 * 2) forecastExpense > budget => risk
 * 3) percentUsed >= 0.85 => neutral warning
 * else => return null (so fallback to pace-based logic)
 */
function budgetVerdict({ budgetAmount, expenseToDate, forecastExpense }) {
  if (!budgetAmount || budgetAmount <= 0) return null; // ถ้าไม่มีงบประมาณหรือมีค่าต่ำกว่า 0 คืนค่า null

  if (expenseToDate > budgetAmount) {
    return {
      verdict: "risk", // หากใช้เงินเกินงบประมาณแล้ว
      message: "⚠️ ใช้เงินเกินงบที่ตั้งไว้แล้ว"
    };
  }

  if (forecastExpense > budgetAmount) {
    return {
      verdict: "risk", // หากมีแนวโน้มจะเกินงบ
      message: "⚠️ มีแนวโน้มใช้เงินเกินงบสิ้นเดือน"
    };
  }

  const percentUsed = expenseToDate / budgetAmount; // คำนวณเปอร์เซ็นต์การใช้งานงบประมาณ
  if (percentUsed >= 0.85) {
    return {
      verdict: "neutral", // หากใช้งบประมาณเกิน 85%
      message: "ใกล้เต็มงบแล้ว ควรระวังการใช้จ่ายช่วงที่เหลือ"
    };
  }

  return null; // หากไม่มีข้อผิดปกติ
}

// GET /api/insights/monthly?month=YYYY-MM
router.get("/monthly", async (req, res) => {
  const schema = z.object({
    month: z.string().regex(/^\d{4}-\d{2}$/).optional() // ตรวจสอบ query parameter ว่าเป็นปี-เดือนที่ถูกต้องหรือไม่
  });
  const parsed = schema.safeParse(req.query); // ตรวจสอบว่า query ถูกต้องหรือไม่
  if (!parsed.success) return res.status(400).json({ message: "Invalid query" }); // ส่ง error 400 หาก query ไม่ถูกต้อง

  const month = parsed.data.month ?? new Date().toISOString().slice(0, 7); // หากไม่มี month ให้ใช้เดือนปัจจุบัน
  const { start, end } = monthRangeLocal(month); // คำนวณวันเริ่มต้นและสิ้นสุดของเดือน

  const startISO = isoDate(start);
  const endISO = isoDate(end);

  // -------- Get budget for this month (if set) --------
  const b = await query(
    `SELECT amount FROM budgets WHERE user_id = $1 AND month_key = $2`,
    [req.user.id, month] // ดึงข้อมูลงบประมาณจากฐานข้อมูล
  );
  const budgetAmount = b.rows[0] ? Number(b.rows[0].amount) : null;

  // -------- Monthly totals (full month range) --------
  const cur = await query(
    `
    SELECT
      COALESCE(SUM(CASE WHEN type='income' THEN amount ELSE 0 END), 0)::numeric(14,2) AS income_total,
      COALESCE(SUM(CASE WHEN type='expense' THEN amount ELSE 0 END), 0)::numeric(14,2) AS expense_total
    FROM transactions
    WHERE user_id = $1
      AND occurred_on >= $2::date
      AND occurred_on <  $3::date
    `,
    [req.user.id, startISO, endISO] // ดึงข้อมูลรายได้และการใช้จ่ายจากฐานข้อมูล
  );

  const income = Number(cur.rows[0].income_total);
  const expense = Number(cur.rows[0].expense_total);
  const savings = income - expense;

  // -------- Pace calculation (to-date if current month) --------
  const today = new Date();
  const isCurrentMonth = month === today.toISOString().slice(0, 7);
  const dim = daysInMonthFromKey(month);

  // to-date end (inclusive-ish)
  const effectiveEnd = isCurrentMonth ? isoDate(today) : isoDate(new Date(end.getFullYear(), end.getMonth(), 0)); // วันสุดท้ายของเดือน
  const dayOfMonth = isCurrentMonth ? today.getDate() : dim;
  const d = Math.max(1, dayOfMonth);

  const upto = await query(
    `
    SELECT
      COALESCE(SUM(CASE WHEN type='income' THEN amount ELSE 0 END), 0)::numeric(14,2) AS income_to_date,
      COALESCE(SUM(CASE WHEN type='expense' THEN amount ELSE 0 END), 0)::numeric(14,2) AS expense_to_date
    FROM transactions
    WHERE user_id = $1
      AND occurred_on >= $2::date
      AND occurred_on <= $3::date
    `,
    [req.user.id, startISO, effectiveEnd] // ดึงข้อมูลรายได้และการใช้จ่ายที่เกิดขึ้นจนถึงวันนี้
  );

  const incomeToDate = Number(upto.rows[0].income_to_date);
  const expenseToDate = Number(upto.rows[0].expense_to_date);

  const incomePerDay = incomeToDate / d;
  const expensePerDay = expenseToDate / d;

  const forecastIncome = isCurrentMonth ? incomePerDay * dim : income;
  const forecastExpense = isCurrentMonth ? expensePerDay * dim : expense;

  // -------- Baseline from last 3 full months (before current month) --------
  const base = await query(
    `
    WITH months AS (
      SELECT
        date_trunc('month', occurred_on)::date AS m,
        COALESCE(SUM(CASE WHEN type='income' THEN amount ELSE 0 END), 0)::numeric(14,2) AS income_total,
        COALESCE(SUM(CASE WHEN type='expense' THEN amount ELSE 0 END), 0)::numeric(14,2) AS expense_total
      FROM transactions
      WHERE user_id = $1
        AND occurred_on < $2::date
      GROUP BY 1
      ORDER BY 1 DESC
      LIMIT 3
    )
    SELECT
      COALESCE(AVG(income_total), 0)::numeric(14,2) AS avg_income,
      COALESCE(AVG(expense_total), 0)::numeric(14,2) AS avg_expense
    FROM months
    `,
    [req.user.id, startISO] // ดึงข้อมูลค่าเฉลี่ยจาก 3 เดือนก่อนหน้า
  );

  const avgIncome3 = Number(base.rows[0].avg_income);
  const avgExpense3 = Number(base.rows[0].avg_expense);

  const expenseVsAvg = avgExpense3 > 0 ? (forecastExpense - avgExpense3) / avgExpense3 : null;
  const incomeVsAvg = avgIncome3 > 0 ? (forecastIncome - avgIncome3) / avgIncome3 : null;

  // pace ratio vs baseline approx
  const avgExpensePerDayApprox = avgExpense3 > 0 ? (avgExpense3 / dim) : null;
  const paceRatio = (isCurrentMonth && avgExpensePerDayApprox)
    ? (expensePerDay / avgExpensePerDayApprox)
    : null;

  // -------- ✅ Verdict logic (Budget-first) --------
  let verdict = "neutral";
  let message = "เดือนนี้การใช้เงินอยู่ในเกณฑ์ปกติ";

  const fromBudget = budgetVerdict({
    budgetAmount,
    expenseToDate,
    forecastExpense
  });

  if (fromBudget) {
    verdict = fromBudget.verdict;
    message = fromBudget.message;
  } else {
    // fallback: pace-based verdict (เดิม)
    if (isCurrentMonth && paceRatio !== null) {
      if (paceRatio >= 1.15) {
        verdict = "risk";
        message = "เดือนนี้ใช้เงินเร็วกว่าเฉลี่ย อาจจบเดือนด้วยรายจ่ายสูง";
      } else if (paceRatio <= 0.90) {
        verdict = "good";
        message = "เดือนนี้ใช้เงินช้ากว่าเฉลี่ย มีแนวโน้มประหยัดมากขึ้น";
      }
    }
  }

  // -------- Score (0-100) --------
  // เน้น budget + pace (ไม่เน้น “เกินเงินออม”)
  let score = 60;

  // budget impact
  if (budgetAmount && budgetAmount > 0) {
    const used = expenseToDate / budgetAmount; // >1 means exceed
    // used 0..1 => +, >1 => penalty
    score = score - (used - 0.65) * 55; // 65% sweet spot
  }

  // pace impact
  if (paceRatio !== null) {
    score = score - (paceRatio - 1) * 25;
  }

  // clamp
  score = Math.round(clamp(score, 0, 100));

  // budget status for UI
  const budgetPercentUsed = (budgetAmount && budgetAmount > 0) ? (expenseToDate / budgetAmount) : null;
  const budgetRemaining = (budgetAmount && budgetAmount > 0) ? (budgetAmount - expenseToDate) : null;
  const budgetExceeded = (budgetAmount && budgetAmount > 0) ? (expenseToDate > budgetAmount) : false;

  res.json({
    month,
    isCurrentMonth,
    daysInMonth: dim,
    dayOfMonth: d,

    current: {
      income,
      expense,
      savings
    },

    toDate: {
      income: incomeToDate,
      expense: expenseToDate,
      incomePerDay,
      expensePerDay
    },

    forecast: {
      income: forecastIncome,
      expense: forecastExpense
    },

    baseline: {
      avgIncome3,
      avgExpense3,
      incomeVsAvg,
      expenseVsAvg
    },

    pace: {
      paceRatio
    },

    budget: {
      budgetAmount,
      expenseToDate,
      remaining: budgetRemaining,
      percentUsed: budgetPercentUsed,
      exceeded: budgetExceeded
    },

    ai: {
      verdict,   // "good" | "neutral" | "risk"
      message,
      score
    }
  });
});

export default router; // ส่งออก router สำหรับใช้งานในส่วนอื่น ๆ
