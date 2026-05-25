const express = require("express");
const router = express.Router();
const { db } = require("../../firebase");
const { shuffleArray, assignRoles, resolveDawn, checkWin } = require("./logic");

// Helper to get room reference
const getRoomRef = (roomId) => db.ref(`rooms/${roomId}`);

// Helper to get room data once
const getRoomData = async (roomId) => {
  const snap = await getRoomRef(roomId).once("value");
  return snap.exists() ? snap.val() : null;
};

/**
 * [POST] /settings — Cập nhật cài đặt vai trò (chỉ Host)
 */
router.post("/settings", async (req, res) => {
  try {
    const { roomId, playerId, settings } = req.body;
    const roomRef = getRoomRef(roomId);
    const roomData = await getRoomData(roomId);

    if (!roomData) {
      return res.status(404).json({ success: false, error: "Phòng không tồn tại" });
    }
    if (roomData.meta?.hostPlayerId !== playerId) {
      return res.status(403).json({ success: false, error: "Chỉ chủ phòng mới được đổi cài đặt" });
    }

    await roomRef.child("settings").update(settings);
    res.json({ success: true });
  } catch (error) {
    console.error("Lỗi cập nhật settings:", error);
    res.status(500).json({ success: false, error: "Lỗi server" });
  }
});

/**
 * [POST] /start-game — Bắt đầu game, chia vai trò
 */
router.post("/start-game", async (req, res) => {
  try {
    const { roomId, playerId } = req.body;
    const roomRef = getRoomRef(roomId);
    const roomData = await getRoomData(roomId);

    if (!roomData) {
      return res.status(404).json({ success: false, error: "Phòng không tồn tại" });
    }
    if (roomData.meta?.hostPlayerId !== playerId) {
      return res.status(403).json({ success: false, error: "Chỉ chủ phòng mới được bắt đầu" });
    }

    const players = roomData.players || {};
    const playerIds = Object.keys(players);
    const playerCount = playerIds.length;

    // Lấy settings hoặc dùng mặc định
    const rawSettings = roomData.settings || {};
    const settings = {
      wolfCount: Number(rawSettings.wolfCount) || 1,
      enableSeer: rawSettings.enableSeer === true || (rawSettings.enableSeer === undefined && true),
      enableWitch: rawSettings.enableWitch === true || (rawSettings.enableWitch === undefined && true),
      enableGuard: rawSettings.enableGuard === true || (rawSettings.enableGuard === undefined && true),
      discussionTimerSec: Number(rawSettings.discussionTimerSec) || 180,
      voteTimerSec: Number(rawSettings.voteTimerSec) || 60,
      wolfTimerSec: Number(rawSettings.wolfTimerSec) || 120,
      roleTimerSec: Number(rawSettings.roleTimerSec) || 30
    };

    // Validation vai trò
    if (playerCount < 3) {
      return res.status(400).json({ success: false, error: "Cần ít nhất 3 người chơi để bắt đầu Ma Sói!" });
    }
    if (settings.wolfCount < 1) {
      return res.status(400).json({ success: false, error: "Phải có ít nhất 1 Ma Sói!" });
    }
    if (settings.wolfCount >= playerCount / 2) {
      return res.status(400).json({ success: false, error: "Số lượng Ma Sói quá nhiều (phải ít hơn 1/2 người chơi)!" });
    }

    const specialRolesCount = (settings.enableSeer ? 1 : 0) + (settings.enableWitch ? 1 : 0) + (settings.enableGuard ? 1 : 0);
    const villagersCount = playerCount - settings.wolfCount - specialRolesCount;
    if (villagersCount < 1) {
      return res.status(400).json({ success: false, error: "Cần thêm người chơi hoặc bớt vai trò đặc biệt để có ít nhất 1 Dân Làng!" });
    }

    // Chia vai trò
    const roleAssignments = assignRoles(playerIds, settings);

    // Cập nhật trạng thái từng người chơi
    const updates = {};
    playerIds.forEach((pid) => {
      updates[`players/${pid}/role`] = roleAssignments[pid];
      updates[`players/${pid}/isAlive`] = true;
      updates[`players/${pid}/isMayor`] = false;
      updates[`players/${pid}/isReady`] = false;
    });

    // Thiết lập nightState và meta ban đầu
    updates["meta/phase"] = "role_reveal";
    updates["meta/currentRound"] = 1;
    updates["meta/roleRevealStartedAt"] = Date.now();
    updates["nightState"] = {
      round: 1,
      currentStep: 0,
      stepStartedAt: Date.now(),
      wolfVotes: null,
      wolfTarget: null,
      guardTarget: null,
      guardLastTarget: null,
      witchSave: false,
      witchKill: null,
      witchHealRemaining: true,
      witchPoisonRemaining: true,
      seerTarget: null,
      seerResult: null
    };
    updates["dayState"] = null;
    updates["mayorElection"] = null;
    updates["gameResult"] = null;
    updates["wolfChat"] = null;

    await roomRef.update(updates);
    res.json({ success: true });
  } catch (error) {
    console.error("Lỗi bắt đầu game:", error);
    res.status(500).json({ success: false, error: "Lỗi server" });
  }
});

/**
 * [POST] /start-election — Chuyển từ Reveal Role sang Bầu Thị Trưởng
 */
router.post("/start-election", async (req, res) => {
  try {
    const { roomId, playerId } = req.body;
    const roomRef = getRoomRef(roomId);
    const roomData = await getRoomData(roomId);

    if (!roomData) return res.status(404).json({ success: false, error: "Phòng không tồn tại" });
    if (roomData.meta?.hostPlayerId !== playerId) {
      return res.status(403).json({ success: false, error: "Chỉ chủ phòng mới được chuyển sang bầu thị trưởng" });
    }

    await roomRef.update({
      "meta/phase": "mayor_election",
      "mayorElection": {
        votes: null,
        mayorId: null,
        startedAt: Date.now()
      }
    });

    res.json({ success: true });
  } catch (error) {
    console.error("Lỗi chuyển sang bầu thị trưởng:", error);
    res.status(500).json({ success: false, error: "Lỗi server" });
  }
});

/**
 * [POST] /mayor-vote — Bỏ phiếu bầu Thị Trưởng
 */
router.post("/mayor-vote", async (req, res) => {
  try {
    const { roomId, playerId, targetId } = req.body;
    const roomRef = getRoomRef(roomId);
    const roomData = await getRoomData(roomId);

    if (!roomData) return res.status(404).json({ success: false, error: "Phòng không tồn tại" });
    if (roomData.meta?.phase !== "mayor_election") {
      return res.status(400).json({ success: false, error: "Không ở trong giai đoạn bầu thị trưởng" });
    }
    if (!roomData.players?.[playerId]?.isAlive) {
      return res.status(403).json({ success: false, error: "Bạn đã chết hoặc không tham gia" });
    }

    // Ghi nhận vote
    await roomRef.child(`mayorElection/votes/${playerId}`).set(targetId);

    // Kiểm tra xem tất cả mọi người đã vote xong chưa
    const alivePlayerIds = Object.keys(roomData.players).filter(pid => roomData.players[pid].isAlive);
    const updatedRoom = await getRoomData(roomId);
    const votes = updatedRoom.mayorElection?.votes || {};

    if (Object.keys(votes).length >= alivePlayerIds.length) {
      if (updatedRoom.meta?.phase !== "mayor_election") return res.json({ success: true });

      // Đếm phiếu bầu
      const counts = {};
      Object.values(votes).forEach(tid => {
        counts[tid] = (counts[tid] || 0) + 1;
      });

      let maxVotes = 0;
      let candidates = [];
      Object.entries(counts).forEach(([tid, count]) => {
        if (count > maxVotes) {
          maxVotes = count;
          candidates = [tid];
        } else if (count === maxVotes) {
          candidates.push(tid);
        }
      });

      // Nếu không có ai vote, chọn random trong số những người sống
      let mayorId;
      if (candidates.length === 0) {
        mayorId = alivePlayerIds[Math.floor(Math.random() * alivePlayerIds.length)];
      } else {
        // Nếu hòa phiếu, random một trong những người hòa
        mayorId = candidates[Math.floor(Math.random() * candidates.length)];
      }

      // Cập nhật Thị Trưởng và chuyển sang kết quả bầu thị trưởng
      const updates = {
        [`players/${mayorId}/isMayor`]: true,
        "meta/phase": "mayor_result",
        "mayorElection/mayorId": mayorId,
        "mayorElection/resultStartedAt": Date.now()
      };
      await roomRef.update(updates);
    }

    res.json({ success: true });
  } catch (error) {
    console.error("Lỗi bầu thị trưởng:", error);
    res.status(500).json({ success: false, error: "Lỗi server" });
  }
});

/**
 * [POST] /start-night — Chuyển từ màn hình kết quả Thị trưởng sang Đêm đầu tiên
 */
router.post("/start-night", async (req, res) => {
  try {
    const { roomId, playerId } = req.body;
    const roomRef = getRoomRef(roomId);
    const roomData = await getRoomData(roomId);

    if (!roomData) return res.status(404).json({ success: false, error: "Phòng không tồn tại" });
    
    // (Tuỳ chọn: kiểm tra Host. Hiện tại cho phép tự chuyển từ auto-skip client)
    
    const updates = {
      "meta/phase": "night",
      "nightState/currentStep": 0,
      "nightState/stepStartedAt": Date.now()
    };
    await roomRef.update(updates);
    
    res.json({ success: true });
  } catch (error) {
    console.error("Lỗi bắt đầu đêm:", error);
    res.status(500).json({ success: false, error: "Lỗi server" });
  }
});

/**
 * [POST] /advance-step — Tăng step ban đêm (Server auto skip logic)
 */
const runAdvanceStep = async (roomId, roomRef, roomData) => {
  const currentStep = roomData.nightState?.currentStep || 0;
  const settings = roomData.settings || {};
  const players = roomData.players || {};

  let nextStep = currentStep + 1;

  // Tìm các người chơi đại diện cho các vai trò để check xem họ có còn sống không
  const checkAlive = (role) => {
    return Object.values(players).some(p => p.role === role && p.isAlive);
  };

  // Logic tự động bỏ qua các bước của vai trò không active hoặc đã chết
  let shouldSkip = true;
  while (shouldSkip && nextStep < 8) {
    shouldSkip = false;

    // Step 3: GUARD_TURN
    if (nextStep === 3) {
      if (!settings.enableGuard || !checkAlive("guard")) {
        nextStep = 5; // Skip thẳng qua WITCH_TURN
        shouldSkip = true;
      }
    }
    // Step 5: WITCH_TURN
    else if (nextStep === 5) {
      if (!settings.enableWitch || !checkAlive("witch")) {
        nextStep = 7; // Skip thẳng qua SEER_TURN
        shouldSkip = true;
      }
    }
    // Step 7: SEER_TURN
    else if (nextStep === 7) {
      if (!settings.enableSeer || !checkAlive("seer")) {
        nextStep = 8; // Skip thẳng qua REST_END
        shouldSkip = true;
      }
    }
  }

  if (nextStep >= 8) {
    // Kết thúc đêm -> Tính toán Bình Minh
    await roomRef.child("nightState/currentStep").set(8);
    await roomRef.child("nightState/stepStartedAt").set(Date.now());
    
    // Tự động giải quyết dawn sau 5s nữa (REST_END) hoặc giải quyết luôn và chuyển phase sang "dawn"
    // Để an toàn, client / host sẽ gọi API `/resolve-dawn` sau khi step 8 countdown xong.
  } else {
    await roomRef.child("nightState/currentStep").set(nextStep);
    await roomRef.child("nightState/stepStartedAt").set(Date.now());
  }
};

router.post("/advance-step", async (req, res) => {
  try {
    const { roomId } = req.body;
    const roomRef = getRoomRef(roomId);
    const roomData = await getRoomData(roomId);

    if (!roomData) return res.status(404).json({ success: false, error: "Phòng không tồn tại" });

    await runAdvanceStep(roomId, roomRef, roomData);
    res.json({ success: true });
  } catch (error) {
    console.error("Lỗi advance step:", error);
    res.status(500).json({ success: false, error: "Lỗi server" });
  }
});

/**
 * [POST] /wolf-vote — Ma Sói chọn nạn nhân cắn
 */
router.post("/wolf-vote", async (req, res) => {
  try {
    const { roomId, playerId, targetId } = req.body;
    const roomRef = getRoomRef(roomId);
    const roomData = await getRoomData(roomId);

    if (!roomData) return res.status(404).json({ success: false, error: "Phòng không tồn tại" });
    
    const player = roomData.players?.[playerId];
    if (!player || player.role !== "wolf" || !player.isAlive) {
      return res.status(403).json({ success: false, error: "Chỉ Ma Sói còn sống mới được vote cắn!" });
    }

    // Set vote của sói này
    await roomRef.child(`nightState/wolfVotes/${playerId}`).set(targetId);

    // Kiểm tra xem tất cả các sói còn sống đã vote chưa
    const aliveWolves = Object.keys(roomData.players).filter(
      pid => roomData.players[pid].role === "wolf" && roomData.players[pid].isAlive
    );

    const updatedRoom = await getRoomData(roomId);
    const wolfVotes = updatedRoom.nightState?.wolfVotes || {};

    if (Object.keys(wolfVotes).length >= aliveWolves.length) {
      // Đếm phiếu cắn
      const counts = {};
      Object.values(wolfVotes).forEach(tid => {
        if (tid) counts[tid] = (counts[tid] || 0) + 1;
      });

      let maxVotes = 0;
      let targetIdChosen = null;
      let tie = false;

      Object.entries(counts).forEach(([tid, count]) => {
        if (count > maxVotes) {
          maxVotes = count;
          targetIdChosen = tid;
          tie = false;
        } else if (count === maxVotes) {
          tie = true;
        }
      });

      // Nếu hòa phiếu, random một trong những người hòa
      if (tie) {
        const candidates = Object.keys(counts).filter(tid => counts[tid] === maxVotes);
        targetIdChosen = candidates[Math.floor(Math.random() * candidates.length)];
      }

      await roomRef.child("nightState/wolfTarget").set(targetIdChosen);

      // Tự động chuyển qua step 2 (Sói ngủ đi)
      await roomRef.child("nightState/currentStep").set(2);
      await roomRef.child("nightState/stepStartedAt").set(Date.now());
    }

    res.json({ success: true });
  } catch (error) {
    console.error("Lỗi sói vote:", error);
    res.status(500).json({ success: false, error: "Lỗi server" });
  }
});

/**
 * [POST] /wolf-chat — Sói gửi tin nhắn chat mật
 */
router.post("/wolf-chat", async (req, res) => {
  try {
    const { roomId, playerId, text } = req.body;
    const roomRef = getRoomRef(roomId);
    const roomData = await getRoomData(roomId);

    if (!roomData) return res.status(404).json({ success: false, error: "Phòng không tồn tại" });

    const player = roomData.players?.[playerId];
    if (!player || player.role !== "wolf" || !player.isAlive) {
      return res.status(403).json({ success: false, error: "Chỉ Ma Sói còn sống mới được chat mật!" });
    }

    const newMessageRef = roomRef.child("wolfChat").push();
    await newMessageRef.set({
      senderId: playerId,
      senderName: player.username,
      text,
      timestamp: Date.now()
    });

    res.json({ success: true });
  } catch (error) {
    console.error("Lỗi wolf chat:", error);
    res.status(500).json({ success: false, error: "Lỗi server" });
  }
});

/**
 * [POST] /guard-protect — Bảo Vệ chọn mục tiêu bảo vệ
 */
router.post("/guard-protect", async (req, res) => {
  try {
    const { roomId, playerId, targetId } = req.body;
    const roomRef = getRoomRef(roomId);
    const roomData = await getRoomData(roomId);

    if (!roomData) return res.status(404).json({ success: false, error: "Phòng không tồn tại" });

    const player = roomData.players?.[playerId];
    if (!player || player.role !== "guard" || !player.isAlive) {
      return res.status(403).json({ success: false, error: "Chỉ Bảo Vệ còn sống mới được hành động!" });
    }

    // Không được bảo vệ một người hai đêm liên tiếp
    const lastTarget = roomData.nightState?.guardLastTarget;
    if (targetId && targetId === lastTarget) {
      return res.status(400).json({ success: false, error: "Bạn không được bảo vệ cùng 1 người hai đêm liên tiếp!" });
    }

    await roomRef.child("nightState/guardTarget").set(targetId);
    await roomRef.child("nightState/guardLastTarget").set(targetId);

    // Tự động chuyển qua step 4 (Bảo vệ ngủ đi)
    await roomRef.child("nightState/currentStep").set(4);
    await roomRef.child("nightState/stepStartedAt").set(Date.now());

    res.json({ success: true });
  } catch (error) {
    console.error("Lỗi bảo vệ chọn mục tiêu:", error);
    res.status(500).json({ success: false, error: "Lỗi server" });
  }
});

/**
 * [POST] /witch-action — Phù Thủy dùng bình thuốc
 */
router.post("/witch-action", async (req, res) => {
  try {
    const { roomId, playerId, save, killPlayerId } = req.body; // save: boolean, killPlayerId: string/null
    const roomRef = getRoomRef(roomId);
    const roomData = await getRoomData(roomId);

    if (!roomData) return res.status(404).json({ success: false, error: "Phòng không tồn tại" });

    const player = roomData.players?.[playerId];
    if (!player || player.role !== "witch" || !player.isAlive) {
      return res.status(403).json({ success: false, error: "Chỉ Phù Thủy còn sống mới được hành động!" });
    }

    const updates = {};
    
    // Bình cứu
    if (save && roomData.nightState?.witchHealRemaining) {
      updates["nightState/witchSave"] = true;
      updates["nightState/witchHealRemaining"] = false;
    } else {
      updates["nightState/witchSave"] = false;
    }

    // Bình độc
    if (killPlayerId && roomData.nightState?.witchPoisonRemaining) {
      updates["nightState/witchKill"] = killPlayerId;
      updates["nightState/witchPoisonRemaining"] = false;
    } else {
      updates["nightState/witchKill"] = null;
    }

    await roomRef.update(updates);

    // Tự động chuyển qua step 6 (Phù thủy ngủ đi)
    await roomRef.child("nightState/currentStep").set(6);
    await roomRef.child("nightState/stepStartedAt").set(Date.now());

    res.json({ success: true });
  } catch (error) {
    console.error("Lỗi phù thủy chọn mục tiêu:", error);
    res.status(500).json({ success: false, error: "Lỗi server" });
  }
});

/**
 * [POST] /seer-check — Tiên Tri soi vai trò
 */
router.post("/seer-check", async (req, res) => {
  try {
    const { roomId, playerId, targetId } = req.body;
    const roomRef = getRoomRef(roomId);
    const roomData = await getRoomData(roomId);

    if (!roomData) return res.status(404).json({ success: false, error: "Phòng không tồn tại" });

    const player = roomData.players?.[playerId];
    if (!player || player.role !== "seer" || !player.isAlive) {
      return res.status(403).json({ success: false, error: "Chỉ Tiên Tri còn sống mới được hành động!" });
    }

    const targetPlayer = roomData.players?.[targetId];
    if (!targetPlayer) {
      return res.status(400).json({ success: false, error: "Mục tiêu soi không tồn tại" });
    }

    // Phe sói hay dân
    const result = targetPlayer.role === "wolf" ? "wolf" : "villager";

    await roomRef.child("nightState/seerTarget").set(targetId);
    await roomRef.child("nightState/seerResult").set(result);

    // Tự động chuyển qua step 8 (Trời sáng rồi)
    await roomRef.child("nightState/currentStep").set(8);
    await roomRef.child("nightState/stepStartedAt").set(Date.now());

    res.json({ success: true, result });
  } catch (error) {
    console.error("Lỗi tiên tri soi:", error);
    res.status(500).json({ success: false, error: "Lỗi server" });
  }
});

/**
 * [POST] /resolve-dawn — Tính toán bình minh (Host gọi sau khi step 8 đếm ngược xong)
 */
router.post("/resolve-dawn", async (req, res) => {
  try {
    const { roomId, playerId } = req.body;
    const roomRef = getRoomRef(roomId);
    const roomData = await getRoomData(roomId);

    if (!roomData) return res.status(404).json({ success: false, error: "Phòng không tồn tại" });
    if (roomData.meta?.hostPlayerId !== playerId) {
      return res.status(403).json({ success: false, error: "Chỉ chủ phòng mới được chuyển giao giai đoạn" });
    }

    const nightState = roomData.nightState || {};
    const players = roomData.players || {};

    const { dead, announcement } = resolveDawn(nightState, players);

    // Cập nhật isAlive = false cho những người đã chết đêm qua
    const updates = {};
    dead.forEach(pid => {
      updates[`players/${pid}/isAlive`] = false;
      // Nếu người chết là thị trưởng -> mất ngôi thị trưởng
      updates[`players/${pid}/isMayor`] = false;
    });

    // Lấy lại danh sách player sau cập nhật để check win
    const updatedPlayers = { ...players };
    dead.forEach(pid => {
      if (updatedPlayers[pid]) {
        updatedPlayers[pid] = { ...updatedPlayers[pid], isAlive: false, isMayor: false };
      }
    });

    const winner = checkWin(updatedPlayers);

    if (winner) {
      // Game Over! Lộ tất cả vai trò
      const revealedRoles = {};
      Object.entries(players).forEach(([pid, p]) => {
        revealedRoles[pid] = p.role;
      });

      updates["meta/phase"] = "game_over";
      updates["gameResult"] = {
        winner,
        revealedRoles
      };
    } else {
      // Thảo luận ban ngày
      const alivePlayers = Object.keys(updatedPlayers).filter(pid => updatedPlayers[pid].isAlive);
      const turnOrder = shuffleArray(alivePlayers);

      updates["meta/phase"] = "dawn";
      updates["dayState"] = {
        announcement,
        deadPlayers: dead,
        dawnStartedAt: Date.now(),
        discussionEndTime: Date.now() + (roomData.settings?.discussionTimerSec || 180) * 1000,
        turnOrder,
        currentTurnIndex: 0,
        currentTurnPlayerId: turnOrder[0] || null,
        turnTimerStartedAt: Date.now(),
        votes: null,
        voteEndTime: null,
        eliminatedPlayerId: null,
        voteChart: null
      };
    }

    await roomRef.update(updates);
    res.json({ success: true, dead, winner });
  } catch (error) {
    console.error("Lỗi resolve dawn:", error);
    res.status(500).json({ success: false, error: "Lỗi server" });
  }
});

/**
 * [POST] /start-discussion — Bắt đầu giai đoạn thảo luận
 */
router.post("/start-discussion", async (req, res) => {
  try {
    const { roomId, playerId } = req.body;
    const roomRef = getRoomRef(roomId);
    const roomData = await getRoomData(roomId);

    if (!roomData) return res.status(404).json({ success: false, error: "Phòng không tồn tại" });
    if (roomData.meta?.hostPlayerId !== playerId) {
      return res.status(403).json({ success: false, error: "Chỉ chủ phòng mới được bắt đầu thảo luận" });
    }

    await roomRef.update({
      "meta/phase": "day_discussion",
      "dayState/discussionEndTime": Date.now() + (roomData.settings?.discussionTimerSec || 180) * 1000,
      "dayState/turnTimerStartedAt": Date.now()
    });

    res.json({ success: true });
  } catch (error) {
    console.error("Lỗi bắt đầu thảo luận:", error);
    res.status(500).json({ success: false, error: "Lỗi server" });
  }
});

/**
 * [POST] /end-discussion — Kết thúc thảo luận, chuyển sang Bầu Chọn
 */
router.post("/end-discussion", async (req, res) => {
  try {
    const { roomId, playerId } = req.body;
    const roomRef = getRoomRef(roomId);
    const roomData = await getRoomData(roomId);

    if (!roomData) return res.status(404).json({ success: false, error: "Phòng không tồn tại" });

    await roomRef.update({
      "meta/phase": "day_vote",
      "dayState/voteEndTime": Date.now() + (roomData.settings?.voteTimerSec || 60) * 1000,
      "dayState/votes": null,
      "dayState/skipVotes": null
    });

    res.json({ success: true });
  } catch (error) {
    console.error("Lỗi kết thúc thảo luận:", error);
    res.status(500).json({ success: false, error: "Lỗi server" });
  }
});

/**
 * [POST] /skip-discussion-vote — Bỏ phiếu bỏ qua thảo luận ban ngày
 */
router.post("/skip-discussion-vote", async (req, res) => {
  try {
    const { roomId, playerId } = req.body;
    const roomRef = getRoomRef(roomId);
    const roomData = await getRoomData(roomId);

    if (!roomData) return res.status(404).json({ success: false, error: "Phòng không tồn tại" });
    if (!roomData.players?.[playerId]?.isAlive) {
      return res.status(403).json({ success: false, error: "Bạn đã chết" });
    }

    await roomRef.child(`dayState/skipVotes/${playerId}`).set(true);

    const updatedRoom = await getRoomData(roomId);
    const skipVotes = updatedRoom.dayState?.skipVotes || {};
    const alivePlayers = Object.keys(updatedRoom.players).filter(pid => updatedRoom.players[pid].isAlive);
    const requiredVotes = Math.ceil(alivePlayers.length / 2);

    // Nếu số người vote lớn hơn hoặc bằng nửa số người còn sống
    if (Object.keys(skipVotes).length >= requiredVotes) {
      await roomRef.update({
        "meta/phase": "day_vote",
        "dayState/voteEndTime": Date.now() + (updatedRoom.settings?.voteTimerSec || 60) * 1000,
        "dayState/votes": null,
        "dayState/skipVotes": null
      });
    }

    res.json({ success: true });
  } catch (error) {
    console.error("Lỗi bỏ phiếu bỏ qua thảo luận:", error);
    res.status(500).json({ success: false, error: "Lỗi server" });
  }
});

/**
 * [POST] /skip-reveal-vote — Bỏ phiếu bỏ qua xem bài ngày 0
 */
router.post("/skip-reveal-vote", async (req, res) => {
  try {
    const { roomId, playerId } = req.body;
    const roomRef = getRoomRef(roomId);
    const roomData = await getRoomData(roomId);

    if (!roomData) return res.status(404).json({ success: false, error: "Phòng không tồn tại" });

    await roomRef.child(`meta/skipRevealVotes/${playerId}`).set(true);

    const updatedRoom = await getRoomData(roomId);
    const skipVotes = updatedRoom.meta?.skipRevealVotes || {};
    const playerCount = Object.keys(updatedRoom.players).length;
    const requiredVotes = Math.ceil(playerCount / 2);

    // Nếu số người vote lớn hơn hoặc bằng nửa số người chơi
    if (Object.keys(skipVotes).length >= requiredVotes) {
      await roomRef.update({
        "meta/phase": "mayor_election",
        "mayorElection": {
          startedAt: Date.now(),
          votes: null
        },
        "meta/skipRevealVotes": null
      });
    }

    res.json({ success: true });
  } catch (error) {
    console.error("Lỗi bỏ phiếu bỏ qua reveal:", error);
    res.status(500).json({ success: false, error: "Lỗi server" });
  }
});

/**
 * [POST] /next-turn — Chuyển lượt thảo luận ban ngày (Người đang nói tự nhấn)
 */
router.post("/next-turn", async (req, res) => {
  try {
    const { roomId, playerId } = req.body;
    const roomRef = getRoomRef(roomId);
    const roomData = await getRoomData(roomId);

    if (!roomData) return res.status(404).json({ success: false, error: "Phòng không tồn tại" });

    const dayState = roomData.dayState;
    if (!dayState) return res.status(400).json({ success: false, error: "Game đang không ở lượt nói ban ngày" });

    if (dayState.currentTurnPlayerId !== playerId) {
      return res.status(403).json({ success: false, error: "Không phải lượt nói của bạn" });
    }

    const nextIndex = dayState.currentTurnIndex + 1;
    if (nextIndex >= dayState.turnOrder.length) {
      // Hết lượt nói -> Chuyển sang VOTE treo cổ
      const updates = {
        "meta/phase": "day_vote",
        "dayState/voteEndTime": Date.now() + (roomData.settings?.voteTimerSec || 60) * 1000,
        "dayState/votes": null
      };
      await roomRef.update(updates);
    } else {
      // Sang người nói tiếp theo
      const nextPlayerId = dayState.turnOrder[nextIndex];
      const updates = {
        "dayState/currentTurnIndex": nextIndex,
        "dayState/currentTurnPlayerId": nextPlayerId,
        "dayState/turnTimerStartedAt": Date.now()
      };
      await roomRef.update(updates);
    }

    res.json({ success: true });
  } catch (error) {
    console.error("Lỗi next turn thảo luận:", error);
    res.status(500).json({ success: false, error: "Lỗi server" });
  }
});

/**
 * [POST] /day-vote — Bỏ phiếu vote treo cổ ban ngày
 */
router.post("/day-vote", async (req, res) => {
  try {
    const { roomId, playerId, targetId } = req.body; // targetId: playerId hoặc "skip"
    const roomRef = getRoomRef(roomId);
    const roomData = await getRoomData(roomId);

    if (!roomData) return res.status(404).json({ success: false, error: "Phòng không tồn tại" });
    if (roomData.meta?.phase !== "day_vote") {
      return res.status(400).json({ success: false, error: "Không ở trong giai đoạn bầu treo cổ" });
    }
    if (!roomData.players?.[playerId]?.isAlive) {
      return res.status(403).json({ success: false, error: "Bạn đã chết hoặc không tham gia" });
    }

    // Lưu vote
    await roomRef.child(`dayState/votes/${playerId}`).set(targetId);

    // Check xem tất cả người sống đã vote chưa
    const alivePlayerIds = Object.keys(roomData.players).filter(pid => roomData.players[pid].isAlive);
    const updatedRoom = await getRoomData(roomId);
    const votes = updatedRoom.dayState?.votes || {};

    if (Object.keys(votes).length >= alivePlayerIds.length) {
      // Đếm phiếu (Ai có isMayor === true thì tính x2)
      const counts = {};
      Object.entries(votes).forEach(([voterId, tid]) => {
        const isMayor = roomData.players[voterId]?.isMayor === true;
        const weight = isMayor ? 2 : 1;
        counts[tid] = (counts[tid] || 0) + weight;
      });

      let maxVotes = 0;
      let targetIdChosen = null;
      let tie = false;

      Object.entries(counts).forEach(([tid, count]) => {
        if (count > maxVotes) {
          maxVotes = count;
          targetIdChosen = tid;
          tie = false;
        } else if (count === maxVotes) {
          tie = true;
        }
      });

      // Nếu hòa phiếu HOẶC vote "skip" chiếm đa số HOẶC không có ai bị đa số phiếu vote
      let eliminatedId = null;
      if (!tie && targetIdChosen && targetIdChosen !== "skip") {
        eliminatedId = targetIdChosen;
      }

      const updates = {};
      updates["dayState/voteChart"] = counts;
      updates["dayState/eliminatedPlayerId"] = eliminatedId || "none";

      const updatedPlayers = { ...roomData.players };

      if (eliminatedId) {
        updates[`players/${eliminatedId}/isAlive`] = false;
        updates[`players/${eliminatedId}/isMayor`] = false; // Mất chức thị trưởng
        updatedPlayers[eliminatedId] = { ...updatedPlayers[eliminatedId], isAlive: false, isMayor: false };
      }

      // Check win condition
      const winner = checkWin(updatedPlayers);

      if (winner) {
        // Lộ vai trò
        const revealedRoles = {};
        Object.entries(roomData.players).forEach(([pid, p]) => {
          revealedRoles[pid] = p.role;
        });

        updates["meta/phase"] = "game_over";
        updates["gameResult"] = {
          winner,
          revealedRoles
        };
      } else {
        updates["meta/phase"] = "day_result";
        updates["dayState/voteResultStartedAt"] = Date.now();
      }

      await roomRef.update(updates);
    }

    res.json({ success: true });
  } catch (error) {
    console.error("Lỗi vote treo cổ:", error);
    res.status(500).json({ success: false, error: "Lỗi server" });
  }
});

/**
 * [POST] /continue — Sang đêm tiếp theo (Host nhấn)
 */
router.post("/continue", async (req, res) => {
  try {
    const { roomId, playerId } = req.body;
    const roomRef = getRoomRef(roomId);
    const roomData = await getRoomData(roomId);

    if (!roomData) return res.status(404).json({ success: false, error: "Phòng không tồn tại" });
    if (roomData.meta?.hostPlayerId !== playerId) {
      return res.status(403).json({ success: false, error: "Chỉ chủ phòng mới được chuyển qua đêm mới" });
    }

    const nextRound = (roomData.meta?.currentRound || 1) + 1;

    // Reset nightState nhưng giữ lại guardLastTarget, witchHealRemaining, witchPoisonRemaining
    const ns = roomData.nightState || {};
    const updates = {
      "meta/phase": "night",
      "meta/currentRound": nextRound,
      "nightState": {
        round: nextRound,
        currentStep: 0,
        stepStartedAt: Date.now(),
        wolfVotes: null,
        wolfTarget: null,
        guardTarget: null,
        guardLastTarget: ns.guardTarget || null, // Bảo vệ không được chọn người này đêm nay
        witchSave: false,
        witchKill: null,
        witchHealRemaining: ns.witchHealRemaining !== false,
        witchPoisonRemaining: ns.witchPoisonRemaining !== false,
        seerTarget: null,
        seerResult: null
      },
      "dayState": null,
      "wolfChat": null
    };

    await roomRef.update(updates);
    res.json({ success: true });
  } catch (error) {
    console.error("Lỗi sang đêm mới:", error);
    res.status(500).json({ success: false, error: "Lỗi server" });
  }
});

/**
 * [POST] /end-game — Dừng cuộc chơi quay về Lobby (Host nhấn)
 */
router.post("/end-game", async (req, res) => {
  try {
    const { roomId, playerId } = req.body;
    const roomRef = getRoomRef(roomId);
    const roomData = await getRoomData(roomId);

    if (!roomData) return res.status(404).json({ success: false, error: "Phòng không tồn tại" });
    if (roomData.meta?.hostPlayerId !== playerId) {
      return res.status(403).json({ success: false, error: "Chỉ chủ phòng mới được thoát game" });
    }

    // Reset người chơi về lobby chờ
    const updates = {
      "meta/phase": "waiting",
      "meta/currentRound": 1,
      "nightState": null,
      "dayState": null,
      "gameResult": null,
      "mayorElection": null,
      "wolfChat": null
    };

    Object.keys(roomData.players || {}).forEach((pid) => {
      updates[`players/${pid}/role`] = null;
      updates[`players/${pid}/isAlive`] = true;
      updates[`players/${pid}/isMayor`] = false;
      updates[`players/${pid}/isReady`] = false;
    });

    await roomRef.update(updates);
    res.json({ success: true });
  } catch (error) {
    console.error("Lỗi thoát game về lobby:", error);
    res.status(500).json({ success: false, error: "Lỗi server" });
  }
});

/**
 * [POST] /end-discussion — Kết thúc thảo luận tự do, chuyển sang bầu treo cổ
 */
router.post("/end-discussion", async (req, res) => {
  try {
    const { roomId, playerId } = req.body;
    const roomRef = getRoomRef(roomId);
    const roomData = await getRoomData(roomId);

    if (!roomData) return res.status(404).json({ success: false });
    if (roomData.meta?.hostPlayerId !== playerId) {
      return res.status(403).json({ success: false });
    }

    const updates = {
      "meta/phase": "day_vote",
      "dayState/voteEndTime": Date.now() + (roomData.settings?.voteTimerSec || 60) * 1000,
      "dayState/votes": null
    };
    await roomRef.update(updates);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false });
  }
});

/**
 * [POST] /end-game-vote — Chọn chơi tiếp hoặc về lobby
 */
router.post("/end-game-vote", async (req, res) => {
  try {
    const { roomId, playerId, vote } = req.body; // 'play_again' or 'lobby'
    const roomRef = getRoomRef(roomId);
    const roomData = await getRoomData(roomId);

    if (!roomData) return res.status(404).json({ success: false });
    
    await roomRef.child(`gameResult/votes/${playerId}`).set(vote);
    
    const updatedRoom = await getRoomData(roomId);
    const votes = updatedRoom.gameResult?.votes || {};
    const players = updatedRoom.players || {};
    
    // Xử lý tự động force_process từ host gửi lên (truyền target_force) 
    const isForce = req.body.force === true;

    if (Object.keys(votes).length >= Object.keys(players).length || isForce) {
      const updates = {
        "meta/phase": "waiting",
        "meta/currentRound": 1,
        "nightState": null,
        "dayState": null,
        "gameResult": null,
        "mayorElection": null,
        "wolfChat": null
      };
      Object.keys(players).forEach(pid => {
        updates[`players/${pid}/role`] = null;
        updates[`players/${pid}/isAlive`] = true;
        updates[`players/${pid}/isMayor`] = false;
        // Mặc định những người chưa vote sẽ là play_again (trừ khi họ đã chọn lobby)
        updates[`players/${pid}/isReady`] = (votes[pid] !== 'lobby');
      });
      await roomRef.update(updates);
    }
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false });
  }
});

// SKELETON status check
router.get("/status", (req, res) => {
  res.json({ game: "werewolf", status: "ready" });
});

module.exports = router;
