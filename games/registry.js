/**
 * ====================================
 * BACKEND GAME REGISTRY — Đăng ký Game Routes
 * ====================================
 * 
 * Auto-mount tất cả game plugin routes vào Express app.
 * Khi thêm game mới, chỉ cần thêm 1 entry vào mảng bên dưới.
 */

const games = [
  {
    id: "spy-finder",
    name: "Spy Finder",
    apiPrefix: "/api/games/spy-finder",
    getRoutes: () => require("./spy-finder/routes"),
  },
  {
    id: "quiz",
    name: "Quiz Battle",
    apiPrefix: "/api/games/quiz",
    getRoutes: () => {
      try { return require("./quiz/routes"); } catch { return null; }
    },
  },
  {
    id: "truth-or-dare",
    name: "Thật Hay Thách",
    apiPrefix: "/api/games/truth-or-dare",
    getRoutes: () => {
      try { return require("./truth-or-dare/routes"); } catch { return null; }
    },
  },
  {
    id: "werewolf",
    name: "Ma Sói",
    apiPrefix: "/api/games/werewolf",
    getRoutes: () => {
      try { return require("./werewolf/routes"); } catch { return null; }
    },
  },
  {
    id: "drawing-guess",
    name: "Vẽ & Đoán",
    apiPrefix: "/api/games/drawing-guess",
    getRoutes: () => {
      try { return require("./drawing-guess/routes"); } catch { return null; }
    },
  },
];

module.exports = {
  games,

  /**
   * Mount tất cả game routes vào Express app
   */
  mountAll(app) {
    games.forEach(game => {
      const routes = game.getRoutes();
      if (routes) {
        app.use(game.apiPrefix, routes);
        console.log(`✅ Game mounted: ${game.name} → ${game.apiPrefix}`);
      } else {
        console.log(`⏭️  Game skipped (no routes): ${game.name}`);
      }
    });
  },

  /**
   * Lấy danh sách game info (cho API nếu cần)
   */
  getGameList() {
    return games.map(g => ({ id: g.id, name: g.name, apiPrefix: g.apiPrefix }));
  }
};
