import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock dependencies used by socket handlers
vi.mock("../broadcast/broadcastRooms.js", () => ({
  broadcastRooms: vi.fn(),
  broadcastAddRoom: vi.fn(),
  broadcastUpdateRoom: vi.fn(),
}));

vi.mock("../room/reconnectRoom.js", () => ({
  default: vi.fn(),
  handleReconnectRoom: vi.fn(),
  startReconnectTimeout: vi.fn(),
}));

vi.mock("../room/leaveRoom.js", () => ({
  default: vi.fn(),
}));

vi.mock("../game/leaveGame.js", () => ({
  default: vi.fn(),
}));

vi.mock("../room/createRoom.js", () => ({
  default: vi.fn(),
  cancelRoomCreation: vi.fn(),
}));

vi.mock("../room/joinRoom.js", () => ({
  default: vi.fn(),
}));

vi.mock("../room/checks.js", () => ({
  checkPlayer: vi.fn(),
}));

vi.mock("../game/startGame.js", () => ({
  default: vi.fn(),
}));

vi.mock("../game/reconnectGame.js", () => ({
  default: vi.fn(),
  startReconnectTimeout: vi.fn(),
}));

vi.mock("../game/round/submission.js", () => ({
  handleSubmitCode: vi.fn(),
}));

vi.mock("../auth.js", () => ({
  default: { api: { getSession: vi.fn() } },
}));

vi.mock("better-auth/node", () => ({
  fromNodeHeaders: vi.fn((h) => h),
}));

vi.mock("../utils/guest.js", () => ({
  getGuestId: vi.fn(() => "guest-1"),
  cancelGuestUsernameTimeout: vi.fn(),
  getGuestUsername: vi.fn(() => "GuestOne"),
  scheduleGuestUsernameDeletion: vi.fn(),
}));

import { rooms, playersInRooms, roomIdToCode } from "../globals.js";
import createRoom from "../room/createRoom.js";
import joinRoom from "../room/joinRoom.js";
import { handleSubmitCode } from "../game/round/submission.js";
import auth from "../auth.js";
import setUpRoomSockets from "./roomSockets.js";
import setUpGameSockets from "./gameSockets.js";
import initSocket from "./socket.js";
import {
  MAX_CONNECTIONS_PER_IP,
  EVENT_RATE_LIMITS,
  getClientIp,
  trackConnection,
  releaseConnection,
  getConnectionCount,
  resetConnectionCounts,
  checkEventRateLimit,
  clearSocketRateLimit,
} from "./socketRateLimiter.js";

const createMockSocket = (overrides = {}) => {
  const listeners = new Map();
  return {
    id: "sock-1",
    data: { id: "u1", username: "alice", displayName: "Alice", isGuest: false },
    handshake: { headers: {}, address: "127.0.0.1" },
    emit: vi.fn(),
    join: vi.fn(),
    leave: vi.fn(),
    on: vi.fn((event, handler) => {
      if (!listeners.has(event)) listeners.set(event, []);
      listeners.get(event).push(handler);
    }),
    trigger: async (event, ...args) => {
      const handlers = listeners.get(event) || [];
      for (const h of handlers) {
        await h(...args);
      }
    },
    ...overrides,
  };
};

beforeEach(() => {
  vi.clearAllMocks();
  resetConnectionCounts();
  for (const key of Object.keys(rooms)) delete rooms[key];
  for (const key of Object.keys(playersInRooms)) delete playersInRooms[key];
  for (const key of Object.keys(roomIdToCode)) delete roomIdToCode[key];
});

describe("prototype-safe global maps", () => {
  it("uses null-prototype objects for rooms, playersInRooms, and roomIdToCode", () => {
    expect(Object.getPrototypeOf(rooms)).toBeNull();
    expect(Object.getPrototypeOf(playersInRooms)).toBeNull();
    expect(Object.getPrototypeOf(roomIdToCode)).toBeNull();

    for (const key of ["__proto__", "constructor", "toString", "valueOf"]) {
      expect(rooms[key]).toBeUndefined();
      expect(playersInRooms[key]).toBeUndefined();
      expect(roomIdToCode[key]).toBeUndefined();
    }
  });
});

describe("socketRateLimiter", () => {
  it("extracts client IP prioritizing cf-connecting-ip, then x-forwarded-for, then handshake.address", () => {
    expect(
      getClientIp({
        handshake: {
          headers: {
            "cf-connecting-ip": " 1.2.3.4 ",
            "x-forwarded-for": "5.6.7.8, 9.10.11.12",
          },
          address: "127.0.0.1",
        },
      }),
    ).toBe("1.2.3.4");

    expect(
      getClientIp({
        handshake: {
          headers: { "x-forwarded-for": "5.6.7.8, 9.10.11.12" },
          address: "127.0.0.1",
        },
      }),
    ).toBe("5.6.7.8");

    expect(
      getClientIp({
        handshake: { headers: {}, address: "10.0.0.1" },
      }),
    ).toBe("10.0.0.1");
  });

  it("enforces concurrent connection limit per IP and decrements on release", () => {
    const sockets = [];
    for (let i = 0; i < MAX_CONNECTIONS_PER_IP; i++) {
      const s = createMockSocket({
        handshake: { headers: {}, address: "203.0.113.10" },
      });
      expect(trackConnection(s).allowed).toBe(true);
      sockets.push(s);
    }

    const extra = createMockSocket({
      handshake: { headers: {}, address: "203.0.113.10" },
    });
    expect(trackConnection(extra).allowed).toBe(false);
    expect(getConnectionCount("203.0.113.10")).toBe(MAX_CONNECTIONS_PER_IP);

    // Releasing one frees a slot; double release is idempotent
    releaseConnection(sockets[0]);
    releaseConnection(sockets[0]);
    expect(getConnectionCount("203.0.113.10")).toBe(MAX_CONNECTIONS_PER_IP - 1);
    expect(trackConnection(extra).allowed).toBe(true);
  });

  it("enforces per-socket sliding-window event rate limits and resets after window", () => {
    const socket = createMockSocket();
    const start = 1_000_000;
    const { max, windowMs } = EVENT_RATE_LIMITS["create-room"];

    for (let i = 0; i < max; i++) {
      expect(checkEventRateLimit(socket, "create-room", start + i * 10)).toBe(
        true,
      );
    }
    expect(checkEventRateLimit(socket, "create-room", start + 1000)).toBe(
      false,
    );

    // After the window passes, requests are allowed again
    expect(
      checkEventRateLimit(socket, "create-room", start + windowMs + 100),
    ).toBe(true);

    clearSocketRateLimit(socket);
  });
});

describe("roomSockets payload validation and rate limiting", () => {
  it("ignores null/undefined/malformed payloads without throwing", async () => {
    const io = {};
    const socket = createMockSocket();
    setUpRoomSockets(io, socket);

    const events = [
      "cancel-room-creation",
      "join-room",
      "reconnect-room",
      "leave-room",
      "check-player",
      "public-rooms",
    ];

    for (const event of events) {
      for (const badPayload of [null, undefined, "str", 42, []]) {
        await expect(socket.trigger(event, badPayload)).resolves.toBeUndefined();
      }
    }

    expect(joinRoom).not.toHaveBeenCalled();
  });

  it("handles malformed create-room payload and non-function callback safely", async () => {
    const io = {};
    const socket = createMockSocket();
    setUpRoomSockets(io, socket);

    const cb = vi.fn();
    await socket.trigger("create-room", null, cb);
    expect(cb).toHaveBeenCalledWith({ error: "Invalid room data" });
    expect(createRoom).not.toHaveBeenCalled();

    // Non-function callback should not throw
    await expect(
      socket.trigger("create-room", null, "not-a-fn"),
    ).resolves.toBeUndefined();
  });

  it("rate-limits create-room and catches unexpected errors", async () => {
    const io = {};
    const socket = createMockSocket();
    setUpRoomSockets(io, socket);

    createRoom.mockRejectedValueOnce(new Error("boom"));
    const errCb = vi.fn();
    await socket.trigger("create-room", { roomId: "r1" }, errCb);
    expect(errCb).toHaveBeenCalledWith({ error: "Failed to create room" });

    createRoom.mockResolvedValue(undefined);
    const { max } = EVENT_RATE_LIMITS["create-room"];
    // We already used 1 call above
    for (let i = 1; i < max; i++) {
      await socket.trigger("create-room", { roomId: `r${i}` }, vi.fn());
    }
    const limitedCb = vi.fn();
    await socket.trigger("create-room", { roomId: "overflow" }, limitedCb);
    expect(limitedCb).toHaveBeenCalledWith({
      error: "Too many requests. Please slow down.",
    });
  });
});

describe("gameSockets payload validation and rate limiting", () => {
  it("ignores null/undefined/malformed payloads without throwing", async () => {
    const io = {};
    const socket = createMockSocket();
    setUpGameSockets(io, socket);

    for (const event of ["start-game", "leave-game", "reconnect-game"]) {
      for (const badPayload of [null, undefined, "str", 42, []]) {
        await expect(socket.trigger(event, badPayload)).resolves.toBeUndefined();
      }
    }

    await socket.trigger("submit-code", null);
    expect(socket.emit).toHaveBeenCalledWith("submit-code-error", {
      message: "Invalid submission data",
    });
    expect(handleSubmitCode).not.toHaveBeenCalled();
  });

  it("rate-limits submit-code events", async () => {
    const io = {};
    const socket = createMockSocket();
    setUpGameSockets(io, socket);

    const { max } = EVENT_RATE_LIMITS["submit-code"];
    for (let i = 0; i < max; i++) {
      await socket.trigger("submit-code", {
        code: "ROOM01",
        codeInput: "x",
        language: "javascript",
        timeSubmitted: Date.now(),
      });
    }

    socket.emit.mockClear();
    await socket.trigger("submit-code", {
      code: "ROOM01",
      codeInput: "x",
      language: "javascript",
      timeSubmitted: Date.now(),
    });
    expect(socket.emit).toHaveBeenCalledWith("submit-code-error", {
      message: "Too many submissions. Please slow down.",
    });
  });
});

describe("initSocket connection rate limiting", () => {
  it("rejects connections over MAX_CONNECTIONS_PER_IP and releases on auth error or disconnect", async () => {
    let middleware;
    let onConnection;
    const fakeIo = {
      use: vi.fn((fn) => {
        middleware = fn;
      }),
      on: vi.fn((event, fn) => {
        if (event === "connection") onConnection = fn;
      }),
    };

    initSocket(fakeIo);
    auth.api.getSession.mockResolvedValue(null);

    const ip = "198.51.100.42";
    const connected = [];
    for (let i = 0; i < MAX_CONNECTIONS_PER_IP; i++) {
      const s = createMockSocket({ handshake: { headers: {}, address: ip } });
      const next = vi.fn();
      await middleware(s, next);
      expect(next).toHaveBeenCalledWith();
      onConnection(s);
      connected.push(s);
    }

    // 21st connection is rejected
    const blocked = createMockSocket({
      handshake: { headers: {}, address: ip },
    });
    const blockedNext = vi.fn();
    await middleware(blocked, blockedNext);
    expect(blockedNext).toHaveBeenCalledWith(expect.any(Error));
    expect(blockedNext.mock.calls[0][0].message).toBe("Too many connections");

    // Disconnect one socket -> frees slot
    await connected[0].trigger("disconnect");
    expect(getConnectionCount(ip)).toBe(MAX_CONNECTIONS_PER_IP - 1);

    // If auth throws during middleware, connection slot is released
    auth.api.getSession.mockRejectedValueOnce(new Error("auth failure"));
    const failing = createMockSocket({
      handshake: { headers: {}, address: ip },
    });
    const failNext = vi.fn();
    await middleware(failing, failNext);
    expect(failNext).toHaveBeenCalledWith(expect.any(Error));
    expect(getConnectionCount(ip)).toBe(MAX_CONNECTIONS_PER_IP - 1);
  });
});
