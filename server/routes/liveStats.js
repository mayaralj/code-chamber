// Imports
import express from "express";
import { liveStats } from "../liveStats/precomputeLiveStats.js";
import { totalConnections } from "../socket/socket.js";

// Config
const SEND_INTERVAL_MS = 30 * 1000;
const MAX_SSE_CLIENTS = 500;
const MAX_SSE_PER_IP = 5;

// Set of connected client entries ({ res, cleanup }) and per-IP connection counts
const connectedClients = new Set();
const clientsByIp = new Map();
let broadcastTimer = null;

// Extract client IP (Cloudflare header with fallback to req.ip)
const getClientIp = (req) => {
  const cfIp = req.headers["cf-connecting-ip"];
  if (typeof cfIp === "string" && cfIp.trim()) {
    return cfIp.trim();
  }
  return req.ip || "127.0.0.1";
};

// Helper to write an SSE payload to a single client
const sendToClient = (res, data) => {
  res.write("data: " + JSON.stringify(data) + "\n\n");
};

const getLiveStatsSnapshot = () => ({
  ...(liveStats ?? { message: "Live stats not available yet" }),
  active_users: totalConnections,
});

// Helper to write the current liveStats snapshot to every connected client
const broadcastLiveStats = () => {
  const payload = getLiveStatsSnapshot();
  for (const client of [...connectedClients]) {
    // Send to clients on a try catch but handle any errors incase
    try {
      sendToClient(client.res, payload);
    } catch (error) {
      console.error("Error sending to client:", error);
      client.cleanup();
    }
  }
};

// Start the shared broadcast interval (only runs while at least one client is connected)
const startBroadcasting = () => {
  if (broadcastTimer) return;
  broadcastTimer = setInterval(broadcastLiveStats, SEND_INTERVAL_MS);
};

// Stop the shared broadcast interval once there are no clients left to send to
const stopBroadcasting = () => {
  clearInterval(broadcastTimer);
  broadcastTimer = null;
};

// Live Stats router
const liveStatsRouter = () => {
  const router = express.Router();

  router.get("/", (req, res) => {
    const clientIp = getClientIp(req);
    const currentIpCount = clientsByIp.get(clientIp) || 0;

    if (currentIpCount >= MAX_SSE_PER_IP) {
      return res.status(429).json({
        error: "Too many concurrent live stats connections from this IP",
      });
    }

    if (connectedClients.size >= MAX_SSE_CLIENTS) {
      return res.status(503).json({
        error: "Live stats connection limit reached",
      });
    }

    let cleanedUp = false;
    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;

      connectedClients.delete(client);

      const remaining = (clientsByIp.get(clientIp) || 1) - 1;
      if (remaining <= 0) {
        clientsByIp.delete(clientIp);
      } else {
        clientsByIp.set(clientIp, remaining);
      }

      // res.end() can error if client already disconnected
      if (!res.writableEnded) {
        try {
          res.end();
        } catch {
          // already closed, nothing to clean up
        }
      }

      // No point running the interval with nobody listening
      if (connectedClients.size === 0) {
        stopBroadcasting();
      }
    };

    const client = { res, cleanup };

    // Register this client and track per-IP count
    connectedClients.add(client);
    clientsByIp.set(clientIp, currentIpCount + 1);

    // Clean up when this client disconnects
    req.on("close", cleanup);

    res.writeHead(200, {
      "Cache-Control": "no-cache",
      "Content-Type": "text/event-stream",
      Connection: "keep-alive",
    });
    res.flushHeaders();

    // Send an immediate snapshot so the client doesn't wait for the next tick
    try {
      sendToClient(res, getLiveStatsSnapshot());
    } catch (error) {
      console.error("Error sending to client:", error);
      cleanup();
      return;
    }

    if (!cleanedUp) {
      startBroadcasting();
    }
  });

  return router;
};

export default liveStatsRouter;
