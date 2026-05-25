/**
 * TRUTH OR DARE — Backend Routes (Skeleton)
 * 
 * TODO: Implement
 * - POST /spin        → Quay vòng xoay chọn người
 * - POST /choose      → Chọn Thật hoặc Thách
 * - POST /complete    → Hoàn thành thử thách
 * - GET  /questions   → Lấy danh sách câu hỏi/thử thách
 */
const express = require("express");
const router = express.Router();

router.get("/status", (req, res) => {
  res.json({ game: "truth-or-dare", status: "coming_soon" });
});

module.exports = router;
