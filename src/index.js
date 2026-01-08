import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import dotenv from "dotenv";

import authRouter from "./routes/auth.js";
import meRouter from "./routes/me.js";
import accountRouter from "./routes/account.js";
import dashboardRouter from "./routes/dashboard.js";
import transactionsRouter from "./routes/transactions.js";
import insightsRouter from "./routes/insights.js";
import budgetsRouter from "./routes/budgets.js";

dotenv.config();

const app = express();

const PORT = Number(process.env.PORT || 8080);
const CORS_ORIGIN = process.env.CORS_ORIGIN || "http://localhost:5173";

app.set("trust proxy", 1); // ✅ สำคัญมากบน Railway/Proxy

app.use(helmet());
app.use(express.json());
app.use(cookieParser());

app.use(
  cors({
    origin: CORS_ORIGIN,
    credentials: true
  })
);

app.get("/health", (_req, res) => res.json({ ok: true }));

app.use("/api/auth", authRouter);
app.use("/api/me", meRouter);
app.use("/api/account", accountRouter);
app.use("/api/dashboard", dashboardRouter);
app.use("/api/transactions", transactionsRouter);
app.use("/api/insights", insightsRouter);
app.use("/api/budgets", budgetsRouter);

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ message: "Internal server error" });
});

app.listen(PORT, () => console.log(`✅ Server listening on ${PORT}`));
