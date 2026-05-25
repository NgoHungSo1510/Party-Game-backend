/**
 * QUIZ GAME — Backend Routes (Skeleton)
 * 
 * TODO: Implement khi phát triển game Quiz
 * 
 * Routes cần thiết:
 * - POST /start      → Bắt đầu quiz (chọn chủ đề, tạo câu hỏi)
 * - POST /answer     → Submit câu trả lời
 * - POST /next       → Chuyển câu hỏi tiếp theo
 * - GET  /leaderboard → Bảng xếp hạng
 */
const express = require("express");
const router = express.Router();

router.get("/status", (req, res) => {
  res.json({ game: "quiz", status: "coming_soon" });
});

module.exports = router;
