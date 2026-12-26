// Imports
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const GUEST_ID_REGEX =
  /^guest-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const makeSocket = (guestId) => ({
  handshake: {
    auth: guestId === undefined ? {} : { guestId },
  },
});

describe("guest utils", () => {
  let getGuestId;
  let getGuestUsername;
  let scheduleGuestUsernameDeletion;
  let cancelGuestUsernameTimeout;

  beforeEach(async () => {
    vi.resetModules();
    vi.useFakeTimers();
    const guestModule = await import("./guest.js");
    getGuestId = guestModule.getGuestId;
    getGuestUsername = guestModule.getGuestUsername;
    scheduleGuestUsernameDeletion = guestModule.scheduleGuestUsernameDeletion;
    cancelGuestUsernameTimeout = guestModule.cancelGuestUsernameTimeout;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("getGuestId", () => {
    it("reuses a valid guest-<uuid> provided by the client", () => {
      const validId = "guest-550e8400-e29b-41d4-a716-446655440000";
      expect(getGuestId(makeSocket(validId))).toBe(validId);
    });

    it("reuses a valid uppercase guest-<uuid> provided by the client", () => {
      const validUpperId = "guest-550E8400-E29B-41D4-A716-446655440000";
      expect(getGuestId(makeSocket(validUpperId))).toBe(validUpperId);
    });

    it("generates a new valid guest-<uuid> when guestId is missing or null", () => {
      expect(getGuestId(makeSocket(undefined))).toMatch(GUEST_ID_REGEX);
      expect(getGuestId(makeSocket(null))).toMatch(GUEST_ID_REGEX);
      expect(getGuestId({ handshake: {} })).toMatch(GUEST_ID_REGEX);
    });

    it("rejects malformed, oversized, __proto__, and non-string guestIds", () => {
      const invalidInputs = [
        "",
        "guest-",
        "guest-1",
        "guest-not-a-valid-uuid",
        "550e8400-e29b-41d4-a716-446655440000",
        "guest-550e8400-e29b-41d4-a716-446655440000-extra",
        "guest-550e8400-e29b-41d4-a716-44665544000g",
        `guest-${"a".repeat(10000)}`,
        "__proto__",
        "guest-__proto__",
        "constructor",
        12345,
        { toString: () => "guest-550e8400-e29b-41d4-a716-446655440000" },
      ];

      for (const invalid of invalidInputs) {
        const result = getGuestId(makeSocket(invalid));
        expect(result).toMatch(GUEST_ID_REGEX);
        expect(result).not.toBe(invalid);
      }
    });
  });

  describe("getGuestUsername", () => {
    it("generates a Guest-<4-char> username and reuses it for the same guestId", () => {
      const guestId = "guest-550e8400-e29b-41d4-a716-446655440001";
      const first = getGuestUsername(guestId);
      const second = getGuestUsername(guestId);

      expect(first).toMatch(/^Guest-[a-z0-9]{4}$/);
      expect(second).toBe(first);
    });

    it("generates unique usernames for different guestIds", () => {
      const guest1 = "guest-550e8400-e29b-41d4-a716-446655440001";
      const guest2 = "guest-550e8400-e29b-41d4-a716-446655440002";

      const username1 = getGuestUsername(guest1);
      const username2 = getGuestUsername(guest2);

      expect(username1).not.toBe(username2);
    });

    it("falls back to an 8-char suffix instead of looping infinitely on repeated collisions", () => {
      vi.spyOn(Math, "random").mockReturnValue(0);

      const guest1 = "guest-550e8400-e29b-41d4-a716-446655440001";
      const guest2 = "guest-550e8400-e29b-41d4-a716-446655440002";

      const username1 = getGuestUsername(guest1);
      expect(username1).toBe("Guest-aaaa");

      const username2 = getGuestUsername(guest2);
      expect(username2).toMatch(/^Guest-[0-9a-f]{8}$/i);
      expect(username2).not.toBe(username1);
    });
  });

  describe("scheduleGuestUsernameDeletion", () => {
    it("cleans up both guestIdToUsername and usernameToGuestId after timeout", () => {
      const randomSpy = vi.spyOn(Math, "random").mockReturnValue(0);

      const guest1 = "guest-550e8400-e29b-41d4-a716-446655440001";
      const guest2 = "guest-550e8400-e29b-41d4-a716-446655440002";

      const originalUsername = getGuestUsername(guest1);
      expect(originalUsername).toBe("Guest-aaaa");

      scheduleGuestUsernameDeletion(guest1);
      vi.advanceTimersByTime(60000);

      // Proves usernameToGuestId was cleaned up: guest2 can now claim "Guest-aaaa"
      // without colliding and falling back to an 8-char suffix.
      const guest2Username = getGuestUsername(guest2);
      expect(guest2Username).toBe("Guest-aaaa");

      // Proves guestIdToUsername was cleaned up: guest1 gets a new username
      // instead of reusing "Guest-aaaa".
      randomSpy.mockReturnValue(0.5);
      const guest1NewUsername = getGuestUsername(guest1);
      expect(guest1NewUsername).not.toBe("Guest-aaaa");
      expect(guest1NewUsername).toMatch(/^Guest-[a-z0-9]{4}$/);
    });

    it("cancels any existing timeout when scheduled repeatedly for the same guestId", () => {
      const randomSpy = vi.spyOn(Math, "random").mockReturnValue(0);
      const guest1 = "guest-550e8400-e29b-41d4-a716-446655440001";

      const username = getGuestUsername(guest1);
      expect(username).toBe("Guest-aaaa");

      scheduleGuestUsernameDeletion(guest1);
      vi.advanceTimersByTime(40000);

      // Reschedule before the first timeout fires
      scheduleGuestUsernameDeletion(guest1);
      vi.advanceTimersByTime(30000);

      // 70s total elapsed since first schedule, but only 30s since second — should still exist
      randomSpy.mockReturnValue(0.5);
      expect(getGuestUsername(guest1)).toBe("Guest-aaaa");

      // Advance the remaining 30s so the second timeout fires
      vi.advanceTimersByTime(30000);
      expect(getGuestUsername(guest1)).not.toBe("Guest-aaaa");
    });
  });

  describe("cancelGuestUsernameTimeout", () => {
    it("prevents deletion when cancelled before timeout expires", () => {
      const randomSpy = vi.spyOn(Math, "random").mockReturnValue(0);
      const guest1 = "guest-550e8400-e29b-41d4-a716-446655440001";

      const username = getGuestUsername(guest1);
      expect(username).toBe("Guest-aaaa");

      scheduleGuestUsernameDeletion(guest1);
      vi.advanceTimersByTime(30000);
      cancelGuestUsernameTimeout(guest1);

      // Advance well past the original 60s timeout
      vi.advanceTimersByTime(120000);

      randomSpy.mockReturnValue(0.5);
      expect(getGuestUsername(guest1)).toBe("Guest-aaaa");
    });
  });
});
