// Imports
import { createServer } from "./server.js";
import { createApp } from "./app.js";
import { startPool } from "./executor/containerPool.js";
import { registerShutdownSignals } from "./shutdown.js";
import initSocket from "./socket/socket.js";
import { startBatchTimer } from "./broadcast/broadcastRooms.js";
import { startLeaderboardCompute } from "./leaderboard/precomputeLeaderboard.js";
import { startLiveStatsCompute } from "./liveStats/precomputeLiveStats.js";
import { startRoomsCleanup } from "./room/roomsCleanup.js";

// Host and Port
const PORT = process.env.PORT || 5000;
const HOST = process.env.HOST || "127.0.0.1";

// Required environment variables
const REQUIRED_ENV_VARS = ["FRONTEND_URL", "BETTER_AUTH_SECRET", "DB_URL"];

const validateEnv = () => {
  const missing = REQUIRED_ENV_VARS.filter(
    (name) => !process.env[name] || !process.env[name].trim(),
  );
  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variable(s): ${missing.join(", ")}`,
    );
  }
};

// Server startup function
const serverStartup = async () => {
  try {
    // Log server startup
    console.log("---- STARTING SERVER ----");

    // Fail fast if required environment variables are missing
    validateEnv();

    // Start the container pool
    await startPool();

    // Create the app and server
    const app = createApp();
    const { server, io } = createServer(app);

    // Start the leaderboard precomputation on an interval
    startLeaderboardCompute();

    // Start the live stats precomputation on an interval
    startLiveStatsCompute();

    // Start batch broadcast updates for browse page to list all rooms
    startBatchTimer(io);

    // Start the rooms cleanup interval to remove inactive rooms
    startRoomsCleanup(io);

    // Socket initialization
    initSocket(io);

    // Start the server
    server.listen(PORT, HOST, () => {
      console.log(`---- SERVER STARTED ON ${HOST}:${PORT} ----`);
    });

    // Register shutdown signals
    registerShutdownSignals();
  } catch (err) {
    // Exit server on error
    console.error("---- SERVER STARTUP FAILED ----", err);
    process.exit(1);
  }
};

// Start the server
serverStartup();
