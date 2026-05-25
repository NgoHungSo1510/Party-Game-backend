/**
 * DRAWING GUESS (Vẽ & Đoán) — Backend Routes (Skeleton)
 * 
 * TODO: Implement
 * - POST /start-round  → Bắt đầu round mới, chọn từ khóa
 * - WS   /draw         → WebSocket stream nét vẽ
 * - POST /guess        → Submit câu đoán
 * - POST /end-round    → Kết thúc round
 */
const express = require("express");
const router = express.Router();

router.get("/status", (req, res) => {
  res.json({ game: "drawing-guess", status: "coming_soon" });
});

module.exports = router;
