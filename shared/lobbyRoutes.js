/**
 * ====================================
 * LOBBY ROUTES — API cho Phòng Chờ Tổng
 * ====================================
 * 
 * Xử lý vote chọn game và chốt game.
 */
const express = require("express");
const router = express.Router();
const { db } = require("../firebase");

// [POST] /api/lobby/start-vote — Bắt đầu vote chọn trò chơi
router.post("/start-vote", async (req, res) => {
  try {
    const { roomId, playerId } = req.body;
    const roomSnap = await db.ref(`rooms/${roomId}`).once("value");
    if (!roomSnap.exists()) return res.status(404).json({ success: false });

    const roomData = roomSnap.val();
    if (roomData.meta.hostPlayerId !== playerId) return res.status(403).json({ success: false });

    await db.ref(`rooms/${roomId}/meta`).update({
      isVotingGame: true,
      voteEndTime: Date.now() + 30000 // 30s
    });
    res.status(200).json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false });
  }
});

// [POST] /api/lobby/cancel-vote — Hủy vote chọn trò chơi
router.post("/cancel-vote", async (req, res) => {
  try {
    const { roomId, playerId } = req.body;
    const roomSnap = await db.ref(`rooms/${roomId}`).once("value");
    if (!roomSnap.exists()) return res.status(404).json({ success: false });

    const roomData = roomSnap.val();
    if (roomData.meta.hostPlayerId !== playerId) return res.status(403).json({ success: false });

    await db.ref(`rooms/${roomId}`).update({
      "meta/isVotingGame": false,
      "meta/voteEndTime": null,
      "gameVotes": null
    });
    res.status(200).json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false });
  }
});

// [POST] /api/lobby/vote-game — Vote chọn trò chơi
router.post("/vote-game", async (req, res) => {
  try {
    const { roomId, playerId, gameId } = req.body;
    if (!roomId || !playerId || !gameId) {
      return res.status(400).json({ success: false, error: "Thiếu thông tin" });
    }

    // Kiểm tra phòng tồn tại
    const roomSnap = await db.ref(`rooms/${roomId}`).once("value");
    if (!roomSnap.exists()) {
      return res.status(404).json({ success: false, error: "Phòng không tồn tại" });
    }

    // Lưu vote
    await db.ref(`rooms/${roomId}/gameVotes/${playerId}`).set(gameId);
    
    res.status(200).json({ success: true });
  } catch (error) {
    console.error("Vote game error:", error);
    res.status(500).json({ success: false, error: "Lỗi server" });
  }
});

// [POST] /api/lobby/confirm-game — Host chốt trò chơi (dựa theo vote)
router.post("/confirm-game", async (req, res) => {
  try {
    const { roomId, playerId } = req.body;
    if (!roomId || !playerId) {
      return res.status(400).json({ success: false, error: "Thiếu thông tin" });
    }

    const roomSnap = await db.ref(`rooms/${roomId}`).once("value");
    if (!roomSnap.exists()) {
      return res.status(404).json({ success: false, error: "Phòng không tồn tại" });
    }

    const roomData = roomSnap.val();
    
    // Chỉ host mới được chốt
    if (roomData.meta.hostPlayerId !== playerId) {
      return res.status(403).json({ success: false, error: "Chỉ host mới được chốt trò chơi" });
    }

    // Tính game có nhiều vote nhất
    const gameVotes = roomData.gameVotes || {};
    const voteCounts = {};
    Object.values(gameVotes).forEach(gId => {
      voteCounts[gId] = (voteCounts[gId] || 0) + 1;
    });

    let topGameId = null;
    let topVotes = 0;
    Object.entries(voteCounts).forEach(([gId, count]) => {
      if (count > topVotes) {
        topVotes = count;
        topGameId = gId;
      }
    });

    if (!topGameId) {
      return res.status(400).json({ success: false, error: "Chưa có ai vote game" });
    }

    // Cập nhật: chọn game + chuyển phase
    await db.ref(`rooms/${roomId}/meta`).update({
      selectedGame: topGameId,
      phase: "game_active",
      isVotingGame: false
    });

    // Reset ready status
    const players = roomData.players || {};
    const updates = {};
    Object.keys(players).forEach(pid => {
      updates[`players/${pid}/isReady`] = false;
    });
    await db.ref(`rooms/${roomId}`).update(updates);

    res.status(200).json({ success: true, selectedGame: topGameId });
  } catch (error) {
    console.error("Confirm game error:", error);
    res.status(500).json({ success: false, error: "Lỗi server" });
  }
});

// [POST] /api/lobby/back-to-lobby — Quay về lobby (từ game)
router.post("/back-to-lobby", async (req, res) => {
  try {
    const { roomId, playerId } = req.body;
    
    const roomSnap = await db.ref(`rooms/${roomId}`).once("value");
    if (!roomSnap.exists()) {
      return res.status(404).json({ success: false, error: "Phòng không tồn tại" });
    }
    
    const roomData = roomSnap.val();
    if (roomData.meta.hostPlayerId !== playerId) {
      return res.status(403).json({ success: false, error: "Chỉ host" });
    }

    // Reset về lobby
    const updates = {
      "meta/phase": "lobby",
      "meta/selectedGame": null,
      "gameVotes": null,
      "gameData": null
    };

    // Reset player states
    Object.keys(roomData.players || {}).forEach(pid => {
      updates[`players/${pid}/isReady`] = false;
      updates[`players/${pid}/role`] = null;
      updates[`players/${pid}/keyword`] = null;
      updates[`players/${pid}/isAlive`] = true;
    });

    await db.ref(`rooms/${roomId}`).update(updates);
    res.status(200).json({ success: true });
  } catch (error) {
    console.error("Back to lobby error:", error);
    res.status(500).json({ success: false, error: "Lỗi server" });
  }
});

module.exports = router;
