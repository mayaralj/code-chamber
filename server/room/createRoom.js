// Imports
import {
  rooms,
  roomIdToCode,
  playersInRooms,
  currentRoomNames,
} from "../globals.js";
import { buildRoomInfo, buildPlayerInfo } from "./roomUtils.js";
import {
  broadcastAddRoom,
  broadcastUpdateRoom,
} from "../broadcast/broadcastRooms.js";
import leaveRoom from "./leaveRoom.js";
import leaveGame from "../game/leaveGame.js";
import db from "../db.js";

// Config
const validDifficulties = ["easy", "medium", "hard"];
export const CODE_LENGTH = 6;
export const MAX_ACTIVE_ROOMS = 500;
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 10;
export const MAX_ROOM_ID_LENGTH = 64;

// Helper to cancel room creation
export const cancelRoomCreation = (io, socket, roomId) => {
  if (typeof roomId !== "string" || !roomId) {
    return;
  }
  // Find the room with the matching roomId
  const code = roomIdToCode[roomId];
  if (!code) {
    return;
  }
  console.log(`Room creation canceled for roomId ${roomId}, code ${code}`);
  leaveRoom(io, socket, code);
};

const generateRandomUniqueCode = () => {
  let code;
  while (code === undefined || rooms[code]) {
    const chars =
      "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    let result = "";
    for (let i = 0; i < CODE_LENGTH; i++) {
      result += chars[Math.floor(Math.random() * chars.length)];
    }
    code = result;
  }
  return code;
};

// Helper to create a room
const createRoom = async (io, socket, roomData, callback) => {
  const safeCallback = typeof callback === "function" ? callback : () => {};

  // Make sure user isnt already creating a room (should never happen but just in case)
  if (socket.isCreatingRoom) {
    return safeCallback({ error: "You are already creating a room" });
  }

  // Get host username
  const username = socket.data?.username;
  if (!username) {
    console.log("Username is required to create a room");
    return safeCallback({ error: "Username is Required to Create a Room" });
  }

  // Validate roomData is a non-null plain object
  if (!roomData || typeof roomData !== "object" || Array.isArray(roomData)) {
    return safeCallback({ error: "Invalid room data" });
  }

  // Cap total active rooms to prevent memory exhaustion
  if (Object.keys(rooms).length >= MAX_ACTIVE_ROOMS) {
    return safeCallback({
      error: "Server room limit reached. Please try again later.",
    });
  }

  // Check if player trying create room while reconnecting in a room (this will kick them out of current and join the new one, should rarely ever happen)
  const existingRoomCode = playersInRooms[socket.data.id];
  const existingRoom = rooms[existingRoomCode];
  let playerInExistingRoom = null;
  if (!existingRoom) {
    // If the existing room doesn't exist, just remove them from playersInRooms and continue
    delete playersInRooms[socket.data.id];
  } else {
    playerInExistingRoom = existingRoom.players.find(
      (p) => p.userId === socket.data.id,
    );
  }

  // If the player is reconnecting in a room, kick them out of the old room
  if (playerInExistingRoom && playerInExistingRoom.isReconnecting) {
    console.log(
      `Player ${username} is trying to create new room while reconnecting in room ${existingRoomCode}, kicking them from the old room`,
    );
    clearTimeout(playerInExistingRoom.disconnectTimeout);
    playerInExistingRoom.disconnectTimeout = null;
    playerInExistingRoom.isReconnecting = false;

    // Check if game started to determine how to leave
    if (existingRoom.isGameStarted) {
      leaveGame(io, socket, existingRoomCode);
    } else {
      leaveRoom(io, socket, existingRoomCode);
    }
    // Broadcast
    broadcastUpdateRoom(io, existingRoom);
  }

  // Check if player is already in a room
  if (playersInRooms[socket.data.id]) {
    console.log("Player is already in a room, cannot create another");
    return safeCallback({
      error: "You are already in a room, cannot create one",
    });
  }

  // Deconstruct room data
  const { roomId, roomName, maxPlayers, isPublic, difficulty } = roomData;
  // Check if all required fields are present
  if (
    !roomId ||
    !roomName ||
    maxPlayers === undefined ||
    maxPlayers === null ||
    isPublic === undefined ||
    !difficulty
  ) {
    return safeCallback({ error: "Missing required room data" });
  }

  // Validate field types and bounds
  if (
    typeof roomId !== "string" ||
    roomId.trim() === "" ||
    roomId.length > MAX_ROOM_ID_LENGTH
  ) {
    return safeCallback({ error: "Invalid room ID" });
  }
  if (typeof roomName !== "string") {
    return safeCallback({ error: "Invalid room name" });
  }
  if (typeof difficulty !== "string") {
    return safeCallback({ error: "Invalid difficulty level" });
  }
  if (typeof isPublic !== "boolean") {
    return safeCallback({ error: "Invalid room visibility" });
  }
  if (
    !Number.isInteger(maxPlayers) ||
    maxPlayers < MIN_PLAYERS ||
    maxPlayers > MAX_PLAYERS
  ) {
    return safeCallback({
      error: `Max players must be an integer between ${MIN_PLAYERS} and ${MAX_PLAYERS}`,
    });
  }

  // Flag player as creating room and guarantee cleanup on every exit path
  socket.isCreatingRoom = true;
  try {
    // Verify room isnt somehow already in active rooms (should never happen but just in case)
    if (roomIdToCode[roomId]) {
      return safeCallback({ error: "Room ID already exists in active rooms" });
    }

    // Verify room id to not already exist in db
    try {
      const { rows } = await db.query(
        "SELECT room_id FROM rooms WHERE room_id = $1",
        [roomId],
      );
      if (rows.length > 0) {
        return safeCallback({ error: "Room ID already exists in database" });
      }
    } catch (error) {
      console.error("Error checking room ID:", error);
      return safeCallback({
        error: "Could not verify room ID. Please try again.",
      });
    }

    // Check if room name is valid
    if (!roomName || roomName.trim() === "") {
      return safeCallback({ error: "Room name is required" });
    }
    if (roomName.length < 3) {
      return safeCallback({ error: "Room name is too short" });
    }
    if (roomName.length > 20) {
      return safeCallback({ error: "Room name is too long" });
    }
    // Check if room name is used by another room
    if (currentRoomNames.has(roomName)) {
      return safeCallback({
        error: "Room name is currently used by another room",
      });
    }

    // Verify difficulty is valid before reserving room name or creating room
    if (!validDifficulties.includes(difficulty.toLowerCase())) {
      return safeCallback({ error: "Invalid difficulty level" });
    }

    currentRoomNames.add(roomName);

    // Create a random code
    const code = generateRandomUniqueCode();

    // Build player info for host
    const hostInfo = buildPlayerInfo(socket);

    // Store roomId to code mapping
    roomIdToCode[roomId] = code;

    // Store new room in active rooms
    rooms[code] = {
      roomId,
      host: hostInfo,
      code,
      players: [hostInfo],
      roomName,
      maxPlayers,
      roundStartTime: null,
      isPublic,
      difficulty,
      isGameStarted: false,
      isGameStarting: false,
      lastActivity: Date.now(),
    };

    // Put the creator in the room
    socket.join(code);
    playersInRooms[socket.data.id] = code;

    // Notify room added
    broadcastAddRoom(io, rooms[code]);

    // call back to the creator
    console.log(`Room ${code} created by ${username}`);
    safeCallback({ roomInfo: buildRoomInfo(rooms[code]) });
  } finally {
    // Always unflag player as creating room
    socket.isCreatingRoom = false;
  }
};

export default createRoom;
