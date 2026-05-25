/**
 * WEREWOLF — Game Logic
 */

/**
 * Hàm xáo trộn mảng (Fisher-Yates)
 */
function shuffleArray(array) {
  const newArr = [...array];
  for (let i = newArr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [newArr[i], newArr[j]] = [newArr[j], newArr[i]];
  }
  return newArr;
}

/**
 * Logic chia vai trò ngẫu nhiên cho Ma Sói
 * @param {string[]} playerIds Danh sách người chơi
 * @param {object} settings Cài đặt từ Host
 */
function assignRoles(playerIds, settings) {
  const { wolfCount, enableSeer, enableWitch, enableGuard } = settings;
  const roles = [];

  // Thêm Ma Sói
  for (let i = 0; i < wolfCount; i++) {
    roles.push("wolf");
  }
  // Thêm các vai đặc biệt
  if (enableSeer) roles.push("seer");
  if (enableWitch) roles.push("witch");
  if (enableGuard) roles.push("guard");

  // Các vị trí còn lại là Dân Làng
  while (roles.length < playerIds.length) {
    roles.push("villager");
  }

  // Xáo trộn vai trò
  const shuffledRoles = shuffleArray(roles);

  // Tạo map playerId -> role
  const assignments = {};
  playerIds.forEach((id, index) => {
    assignments[id] = shuffledRoles[index];
  });

  return assignments;
}

/**
 * Tính toán kết quả đêm (Dawn Resolution)
 * @param {object} nightState Trạng thái đêm hiện tại
 * @param {object} players Thông tin người chơi (để lấy username)
 */
function resolveDawn(nightState, players) {
  const { wolfTarget, guardTarget, witchSave, witchKill } = nightState;
  const deadSet = new Set();

  // Kiểm tra sói cắn được cứu bởi Bảo Vệ hoặc Phù Thủy cứu?
  const isSaved = (wolfTarget && wolfTarget === guardTarget) || (witchSave === true);

  if (wolfTarget && wolfTarget !== "skip" && !isSaved) {
    deadSet.add(wolfTarget);
  }

  if (witchKill) {
    deadSet.add(witchKill);
  }

  const dead = Array.from(deadSet);

  // Tạo announcement tiếng Việt
  let announcement;
  if (dead.length === 0) {
    announcement = "Đêm qua là một đêm bình yên, không ai chết.";
  } else if (dead.length === 1) {
    const name = players[dead[0]]?.username || "Một người dân";
    announcement = `Đêm qua, ${name} đã bị sát hại.`;
  } else {
    const names = dead.map(id => players[id]?.username || "Người dân");
    announcement = `Đêm qua là một đêm thảm khốc, ${names.join(" và ")} đã chết.`;
  }

  return { dead, announcement };
}

/**
 * Kiểm tra điều kiện thắng
 * @param {object} players Danh sách người chơi hiện tại
 */
function checkWin(players) {
  const alivePlayers = Object.entries(players).filter(([_, p]) => p.isAlive);
  const wolves = alivePlayers.filter(([_, p]) => p.role === "wolf");
  const villagers = alivePlayers.filter(([_, p]) => p.role !== "wolf");

  if (wolves.length === 0) {
    return "villagers"; // Dân làng thắng khi hết sói
  }
  if (wolves.length >= villagers.length) {
    return "wolves"; // Sói thắng khi số lượng sói lớn hơn hoặc bằng dân làng
  }
  return null; // Chưa kết thúc
}

module.exports = {
  shuffleArray,
  assignRoles,
  resolveDawn,
  checkWin
};
