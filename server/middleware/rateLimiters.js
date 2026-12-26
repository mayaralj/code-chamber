// Imports
import rateLimit, { ipKeyGenerator } from "express-rate-limit";

// Config
const MINUTE = 60 * 1000;

// Cloudflare-aware IP key generator with IPv6 subnet normalization
export const getClientIp = (req) => {
  const cfIp = req.headers["cf-connecting-ip"];
  const rawIp =
    typeof cfIp === "string" && cfIp.trim() ? cfIp.trim() : req.ip;
  return ipKeyGenerator(rawIp || "127.0.0.1");
};

// Global limited
export const globalLimiter = rateLimit({
  windowMs: 15 * MINUTE,
  max: 3000,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: getClientIp,
});

// Auth Limiter
export const authLimiter = rateLimit({
  windowMs: 15 * MINUTE,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: getClientIp,
});
export const sessionCheckLimiter = rateLimit({
  windowMs: MINUTE,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: getClientIp,
});

// Profile Limiter
export const profileLimiter = rateLimit({
  windowMs: MINUTE,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: getClientIp,
});

// Leaderboard Limiter
export const leaderboardLimiter = rateLimit({
  windowMs: MINUTE,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: getClientIp,
});

// Home Leaderboard Limiter
export const homeLeaderboardLimiter = rateLimit({
  windowMs: MINUTE,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: getClientIp,
});

// Match history limiter
export const matchHistoryLimiter = rateLimit({
  windowMs: MINUTE,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: getClientIp,
});

// Live stats limiter
export const liveStatsLimiter = rateLimit({
  windowMs: MINUTE,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: getClientIp,
});

// Health check limiter
export const healthLimiter = rateLimit({
  windowMs: MINUTE,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: getClientIp,
});
