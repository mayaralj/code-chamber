// Imports
import http from "http";
import { Server } from "socket.io";

// Create server and socket.io instance
export const createServer = (app) => {
  const server = http.createServer(app);
  // Protect against slowloris / stalled requests without affecting long-lived SSE responses
  server.headersTimeout = 15000;
  server.requestTimeout = 30000;

  const io = new Server(server, {
    cors: {
      origin: process.env.FRONTEND_URL || false,
      credentials: true,
    },
    maxHttpBufferSize: 100 * 1024, // 100 KB max WebSocket payload
    // adjust ping interval and timeout to 2 and 3 seconds for faster detection of disconnects
    pingInterval: 2000,
    pingTimeout: 3000,
  });
  return { server, io };
};
