// Imports
import { randomUUID } from "node:crypto";

// Config
const SUFFIX_LENGTH = 4;
const MAX_SUFFIX_ATTEMPTS = 50;
const GUEST_ID_REGEX =
  /^guest-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let guestIdToUsername = new Map();
let usernameToGuestId = new Map();
let deleteGuestUsernameTimeouts = new Map();
const GUEST_USERNAME_REMOVE_TIMEOUT = 60000;

// helper to generate guest suffix
const generateGuestSuffix = () => {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let result = "";
  for (let i = 0; i < SUFFIX_LENGTH; i++) {
    result += chars[Math.floor(Math.random() * chars.length)];
  }
  return result;
};

// Helper to get guest id
export const getGuestId = (socket) => {
  // Reuse guest id from client if it matches strict guest-<uuid> format
  const providedGuestId = socket?.handshake?.auth?.guestId;
  if (
    typeof providedGuestId === "string" &&
    GUEST_ID_REGEX.test(providedGuestId)
  ) {
    return providedGuestId;
  }
  return `guest-${randomUUID()}`;
};

// Helper to cancel guest username timeout
export const cancelGuestUsernameTimeout = (guestId) => {
  if (deleteGuestUsernameTimeouts.has(guestId)) {
    clearTimeout(deleteGuestUsernameTimeouts.get(guestId));
    deleteGuestUsernameTimeouts.delete(guestId);
  }
};

// Helper to get guest username
export const getGuestUsername = (guestId) => {
  // Check if guest username already exists
  let guestUsername = guestIdToUsername.get(guestId);

  // Check if someone else has this name with a different id
  if (
    guestUsername &&
    usernameToGuestId.get(guestUsername.toLowerCase()) !== guestId
  ) {
    guestUsername = null;
  }
  // Generate new
  if (!guestUsername) {
    let candidate = null;
    for (let attempt = 0; attempt < MAX_SUFFIX_ATTEMPTS; attempt++) {
      const nextCandidate = `Guest-${generateGuestSuffix()}`;
      if (!usernameToGuestId.has(nextCandidate.toLowerCase())) {
        candidate = nextCandidate;
        break;
      }
    }
    if (!candidate) {
      candidate = `Guest-${randomUUID().slice(0, 8)}`;
    }
    guestUsername = candidate;
  } else {
    // Make the first letter uppercase for display name
    guestUsername =
      guestUsername.charAt(0).toUpperCase() + guestUsername.slice(1);
  }

  // Add to set
  guestIdToUsername.set(guestId, guestUsername.toLowerCase());
  usernameToGuestId.set(guestUsername.toLowerCase(), guestId);

  return guestUsername;
};

// Helper to remove guest username after timeout
export const scheduleGuestUsernameDeletion = (guestId) => {
  cancelGuestUsernameTimeout(guestId);
  const deleteGuestUsernameTimeout = setTimeout(() => {
    const username = guestIdToUsername.get(guestId);
    guestIdToUsername.delete(guestId);
    if (username && usernameToGuestId.get(username) === guestId) {
      usernameToGuestId.delete(username);
    }
    deleteGuestUsernameTimeouts.delete(guestId);
  }, GUEST_USERNAME_REMOVE_TIMEOUT);
  deleteGuestUsernameTimeouts.set(guestId, deleteGuestUsernameTimeout);
};
