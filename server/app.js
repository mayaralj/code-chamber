// Imports
import express from "express";
import { toNodeHandler } from "better-auth/node";
import auth from "./auth.js";
import profileRouter from "./routes/profile.js";
import leaderboardRouter from "./routes/leaderboard.js";
import homeLeaderboardRouter from "./routes/homeLeaderboard.js";
import serverHealthRouter from "./routes/serverHealth.js";
import matchHistoryRouter from "./routes/matchHistory.js";
import liveStatsRouter from "./routes/liveStats.js";
import cors from "cors";
import {
  globalLimiter,
  authLimiter,
  sessionCheckLimiter,
  profileLimiter,
  leaderboardLimiter,
  homeLeaderboardLimiter,
  matchHistoryLimiter,
  liveStatsLimiter,
  healthLimiter,
} from "./middleware/rateLimiters.js";

// Create app
export const createApp = () => {
  // Create express app
  const app = express();

  // Hide Express fingerprint
  app.disable("x-powered-by");

  // Set up proxy
  app.set("trust proxy", 1);

  // Security headers
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Permissions-Policy",
      "camera=(), microphone=(), geolocation=()",
    );
    next();
  });

  // cors (fail closed if FRONTEND_URL is not set)
  app.use(
    cors({ origin: process.env.FRONTEND_URL || false, credentials: true }),
  );

  // Use the globally applied rate limiter
  app.use(globalLimiter);

  // Auth limiter
  const SENSITIVE_AUTH_PATHS = [
    "/api/auth/sign-in",
    "/api/auth/sign-up",
    "/api/auth/forget-password",
    "/api/auth/reset-password",
  ];

  app.use("/api/auth", (req, res, next) => {
    const isSensitive = SENSITIVE_AUTH_PATHS.some((path) =>
      req.path.startsWith(path.replace("/api/auth", "")),
    );
    return isSensitive
      ? authLimiter(req, res, next)
      : sessionCheckLimiter(req, res, next);
  });
  app.all("/api/auth/*splat", toNodeHandler(auth));

  // express json middleware with body size limit
  app.use(express.json({ limit: "16kb" }));

  // Rest of the API routes with their respective rate limiters
  app.use("/api/profile", profileLimiter, profileRouter());
  app.use("/api/leaderboard", leaderboardLimiter, leaderboardRouter());
  app.use("/api/health", healthLimiter, serverHealthRouter());
  app.use("/api/matchHistory", matchHistoryLimiter, matchHistoryRouter());
  app.use("/api/liveStats", liveStatsLimiter, liveStatsRouter());
  app.use(
    "/api/homeLeaderboard",
    homeLeaderboardLimiter,
    homeLeaderboardRouter(),
  );
  return app;
};
