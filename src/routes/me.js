import express from "express";
import { requireAuth } from "../middleware/authMiddleware.js";

const router = express.Router();

// GET /api/me (protected)
router.get("/", requireAuth, async (req, res) => {
  res.json({
    id: req.user.id,
    name: req.user.name,
    email: req.user.email
  });
});

export default router;
