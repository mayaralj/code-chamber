// Rooms and players in rooms (prototype-safe maps)
export const rooms = Object.create(null);
export const playersInRooms = Object.create(null);
export const roomIdToCode = Object.create(null);
export const currentRoomNames = new Set();
