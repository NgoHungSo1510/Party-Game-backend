// require("dotenv").config();
const express = require("express");
const cors = require("cors");
const roomRoutes = require("./routes/roomRoutes");
const lobbyRoutes = require("./shared/lobbyRoutes");
const gameRegistry = require("./games/registry");

const app = express();

// Middleware
app.use(cors());
app.use(express.json());

// ===== SHARED ROUTES =====
app.use("/api/rooms", roomRoutes);      // Room management (backward compat)
app.use("/api/lobby", lobbyRoutes);     // Lobby: vote game, confirm game

// ===== GAME PLUGIN ROUTES (auto-mount) =====
gameRegistry.mountAll(app);

const PORT = process.env.PORT || 5000;
const http = require('http');
const server = http.createServer(app);
server.listen(PORT, () => {
  console.log(`Backend server is running on port ${server.address().port}`);
});

