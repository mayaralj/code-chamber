// Imports
import handleStartGame from "../game/startGame.js";
import reconnectGame from "../game/reconnectGame.js";
import leaveGame from "../game/leaveGame.js";
import { handleSubmitCode } from "../game/round/submission.js";
import { startReconnectTimeout } from "../game/reconnectGame.js";
import { checkEventRateLimit, isPlainObject } from "./socketRateLimiter.js";

const setUpGameSockets = (io, socket) => {
  socket.on("start-game", async (payload) => {
    try {
      if (!checkEventRateLimit(socket, "start-game")) {
        return;
      }
      if (!isPlainObject(payload) || typeof payload.code !== "string") {
        return;
      }
      await handleStartGame(io, socket, payload.code);
    } catch (error) {
      console.error("Error handling start-game event:", error);
    }
  });

  // Listen for code submission
  socket.on("submit-code", async (submitData) => {
    try {
      if (!checkEventRateLimit(socket, "submit-code")) {
        socket.emit("submit-code-error", {
          message: "Too many submissions. Please slow down.",
        });
        return;
      }
      if (!isPlainObject(submitData)) {
        socket.emit("submit-code-error", {
          message: "Invalid submission data",
        });
        return;
      }
      await handleSubmitCode(io, socket, submitData);
    } catch (error) {
      console.error("Error handling submit-code event:", error);
    }
  });

  // on game leave room
  socket.on("leave-game", (payload) => {
    try {
      if (!checkEventRateLimit(socket, "leave-game")) {
        return;
      }
      if (!isPlainObject(payload) || typeof payload.code !== "string") {
        return;
      }
      console.log("Player leaving game:", socket.id, "from room:", payload.code);
      leaveGame(io, socket, payload.code);
    } catch (error) {
      console.error("Error handling leave-game event:", error);
    }
  });

  // Listen for reconnect game
  socket.on("reconnect-game", (payload) => {
    try {
      if (!checkEventRateLimit(socket, "reconnect-game")) {
        return;
      }
      if (!isPlainObject(payload) || typeof payload.code !== "string") {
        return;
      }
      reconnectGame(io, socket, payload.code);
    } catch (error) {
      console.error("Error handling reconnect-game event:", error);
    }
  });

  // Handle disconnection
  socket.on("disconnect", () => {
    try {
      console.log("Player disconnected:", socket.id);
      startReconnectTimeout(io, socket);
    } catch (error) {
      console.error("Error handling game disconnect event:", error);
    }
  });
};

export default setUpGameSockets;
