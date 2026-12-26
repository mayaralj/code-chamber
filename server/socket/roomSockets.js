// Imports
import { broadcastRooms } from "../broadcast/broadcastRooms.js";
import {
  handleReconnectRoom,
  startReconnectTimeout,
} from "../room/reconnectRoom.js";
import leaveRoom from "../room/leaveRoom.js";
import leaveGame from "../game/leaveGame.js";
import createRoom, { cancelRoomCreation } from "../room/createRoom.js";
import joinRoom from "../room/joinRoom.js";
import { checkPlayer } from "../room/checks.js";
import { rooms, playersInRooms } from "../globals.js";
import { checkEventRateLimit, isPlainObject } from "./socketRateLimiter.js";

// Handle room sockets
const setUpRoomSockets = (io, socket) => {
  // Listen for room creation
  socket.on("create-room", async (roomData, callback) => {
    const safeCallback = typeof callback === "function" ? callback : () => {};
    try {
      if (!checkEventRateLimit(socket, "create-room")) {
        safeCallback({ error: "Too many requests. Please slow down." });
        return;
      }
      if (!isPlainObject(roomData)) {
        safeCallback({ error: "Invalid room data" });
        return;
      }
      await createRoom(io, socket, roomData, safeCallback);
    } catch (error) {
      console.error("Error handling create-room event:", error);
      safeCallback({ error: "Failed to create room" });
    }
  });

  // Handle cancel room creation
  socket.on("cancel-room-creation", (payload) => {
    try {
      if (!checkEventRateLimit(socket, "cancel-room-creation")) {
        return;
      }
      if (!isPlainObject(payload) || typeof payload.roomId !== "string") {
        return;
      }
      cancelRoomCreation(io, socket, payload.roomId);
    } catch (error) {
      console.error("Error handling cancel-room-creation event:", error);
    }
  });

  // Listen for on room join
  socket.on("join-room", (payload) => {
    try {
      if (!checkEventRateLimit(socket, "join-room")) {
        socket.emit("room-join-error", {
          message: "Too many requests. Please slow down.",
        });
        return;
      }
      if (!isPlainObject(payload)) {
        socket.emit("room-join-error", {
          message: "Invalid room code",
        });
        return;
      }
      joinRoom(io, socket, payload.code);
    } catch (error) {
      console.error("Error handling join-room event:", error);
    }
  });

  // Rejoin room event
  socket.on("reconnect-room", (payload) => {
    try {
      if (!checkEventRateLimit(socket, "reconnect-room")) {
        return;
      }
      if (!isPlainObject(payload) || typeof payload.code !== "string") {
        return;
      }
      handleReconnectRoom(io, socket, payload.code);
    } catch (error) {
      console.error("Error handling reconnect-room event:", error);
    }
  });

  // Leave room event
  socket.on("leave-room", (payload) => {
    try {
      if (!checkEventRateLimit(socket, "leave-room")) {
        return;
      }
      if (!isPlainObject(payload) || typeof payload.code !== "string") {
        return;
      }
      leaveRoom(io, socket, payload.code);
    } catch (error) {
      console.error("Error handling leave-room event:", error);
    }
  });

  // Listen for getting all rooms for public rooms page
  socket.on("get-rooms", () => {
    try {
      if (!checkEventRateLimit(socket, "get-rooms")) {
        return;
      }
      broadcastRooms(io, socket);
    } catch (error) {
      console.error("Error handling get-rooms event:", error);
    }
  });

  // Validity checks
  socket.on("check-player", (payload) => {
    try {
      if (!checkEventRateLimit(socket, "check-player")) {
        return;
      }
      if (!isPlainObject(payload) || typeof payload.code !== "string") {
        return;
      }
      checkPlayer(socket, payload.code);
    } catch (error) {
      console.error("Error handling check-player event:", error);
    }
  });

  // On public-rooms page
  socket.on("public-rooms", (payload) => {
    try {
      if (!checkEventRateLimit(socket, "public-rooms")) {
        return;
      }
      if (!isPlainObject(payload) || typeof payload.onPage !== "boolean") {
        return;
      }
      if (payload.onPage) {
        socket.join("public-rooms");
        return;
      }
      socket.leave("public-rooms");
    } catch (error) {
      console.error("Error handling public-rooms event:", error);
    }
  });

  // Handle disconnection
  socket.on("disconnect", () => {
    try {
      startReconnectTimeout(io, socket);
    } catch (error) {
      console.error("Error handling room disconnect event:", error);
    }
  });

  // Handle cleanup of player
  socket.on("cleanup-player", () => {
    try {
      if (!checkEventRateLimit(socket, "cleanup-player")) {
        return;
      }
      // Point of this socket is to cleanup very rare race condition where a player creates or joins a room and the server flags them as disconnected but still creates the room anyways (because it queues for a few seconds for socket).

      const userId = socket.data?.id;
      if (!userId) {
        return;
      }

      // Find if they are in a room
      const code = playersInRooms[userId];
      if (!code) {
        return;
      }

      // Find room
      const room = rooms[code];
      if (!room) {
        return;
      }

      // Remove from room if not game started otherwise remove from game
      if (!room.isGameStarted) {
        leaveRoom(io, socket, code);
      } else {
        leaveGame(io, socket, code);
      }
    } catch (error) {
      console.error("Error handling cleanup-player event:", error);
    }
  });
};

export default setUpRoomSockets;
