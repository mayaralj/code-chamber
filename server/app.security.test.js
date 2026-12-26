import http from "http";
import express from "express";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock auth and DB-dependent routes so createApp() can be tested in isolation
vi.mock("./auth.js", () => ({ default: {} }));
vi.mock("better-auth/node", () => ({
  toNodeHandler: () => (req, res) => res.status(200).json({ ok: true }),
}));
vi.mock("./routes/profile.js", () => ({
  default: () => express.Router(),
}));
vi.mock("./routes/leaderboard.js", () => ({
  default: () => express.Router(),
}));
vi.mock("./routes/homeLeaderboard.js", () => ({
  default: () => express.Router(),
}));
vi.mock("./routes/matchHistory.js", () => ({
  default: () => express.Router(),
}));
vi.mock("./routes/serverHealth.js", () => ({
  default: () => {
    const r = express.Router();
    r.get("/", (req, res) => res.status(200).json({ status: "ok" }));
    return r;
  },
}));
vi.mock("./liveStats/precomputeLiveStats.js", () => ({
  liveStats: { total_users: 42 },
}));
vi.mock("./socket/socket.js", () => ({
  totalConnections: 3,
}));

import { createApp } from "./app.js";
import { createServer } from "./server.js";
import liveStatsRouter from "./routes/liveStats.js";
import { getClientIp, liveStatsLimiter } from "./middleware/rateLimiters.js";

const startTestServer = (app) =>
  new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}`, port });
    });
  });

const stopTestServer = (server) =>
  new Promise((resolve) => {
    server.close(() => resolve());
  });

const openSseConnection = (port, path, headers = {}) =>
  new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path,
        method: "GET",
        headers,
      },
      (res) => {
        if (res.statusCode !== 200) {
          let body = "";
          res.on("data", (chunk) => {
            body += chunk.toString();
          });
          res.on("end", () => {
            resolve({ statusCode: res.statusCode, body, req, res });
          });
          return;
        }
        // Wait for the initial SSE data chunk so the server has registered the client
        res.once("data", (chunk) => {
          resolve({
            statusCode: res.statusCode,
            firstChunk: chunk.toString(),
            req,
            res,
          });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });

describe("HTTP, Express, SSE, and rate-limiter security hardening", () => {
  const originalFrontendUrl = process.env.FRONTEND_URL;

  beforeEach(() => {
    delete process.env.FRONTEND_URL;
  });

  afterEach(() => {
    if (originalFrontendUrl === undefined) {
      delete process.env.FRONTEND_URL;
    } else {
      process.env.FRONTEND_URL = originalFrontendUrl;
    }
    vi.restoreAllMocks();
  });

  it("sets security headers, disables x-powered-by, and fails CORS closed when FRONTEND_URL is unset", async () => {
    const app = createApp();
    const { server, baseUrl } = await startTestServer(app);

    try {
      const res = await fetch(`${baseUrl}/api/health`, {
        headers: {
          Origin: "https://evil.example",
          "cf-connecting-ip": "203.0.113.1",
        },
      });

      expect(res.status).toBe(200);
      expect(res.headers.get("x-powered-by")).toBeNull();
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("x-frame-options")).toBe("DENY");
      expect(res.headers.get("referrer-policy")).toBe("no-referrer");
      expect(res.headers.get("permissions-policy")).toBe(
        "camera=(), microphone=(), geolocation=()",
      );
      expect(res.headers.get("access-control-allow-origin")).toBeNull();
    } finally {
      await stopTestServer(server);
    }
  });

  it("rejects JSON payloads larger than 16kb with 413", async () => {
    const app = createApp();
    app.post("/__test-json", (req, res) => {
      res.status(200).json({ received: true });
    });
    const { server, baseUrl } = await startTestServer(app);

    try {
      const smallRes = await fetch(`${baseUrl}/__test-json`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": "203.0.113.2",
        },
        body: JSON.stringify({ data: "ok" }),
      });
      expect(smallRes.status).toBe(200);

      const largeRes = await fetch(`${baseUrl}/__test-json`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": "203.0.113.2",
        },
        body: JSON.stringify({ data: "x".repeat(20 * 1024) }),
      });
      expect(largeRes.status).toBe(413);
    } finally {
      await stopTestServer(server);
    }
  });

  it("configures HTTP server timeouts and Socket.IO maxHttpBufferSize", () => {
    const app = express();
    const { server, io } = createServer(app);

    try {
      expect(server.headersTimeout).toBe(15000);
      expect(server.requestTimeout).toBe(30000);
      expect(io.opts.maxHttpBufferSize).toBe(100 * 1024);
    } finally {
      io.close();
      server.close();
    }
  });

  it("enforces SSE per-IP limit (429) and decrements counter on disconnect", async () => {
    const app = express();
    app.set("trust proxy", 1);
    app.use("/api/liveStats", liveStatsRouter());
    const { server, port } = await startTestServer(app);

    const openConnections = [];
    try {
      // Open 5 concurrent SSE connections from the same IP
      for (let i = 0; i < 5; i++) {
        const conn = await openSseConnection(port, "/api/liveStats", {
          "cf-connecting-ip": "203.0.113.10",
        });
        expect(conn.statusCode).toBe(200);
        expect(conn.firstChunk).toContain("data:");
        openConnections.push(conn);
      }

      // 6th concurrent connection from the same IP should be rejected with 429
      const sixth = await openSseConnection(port, "/api/liveStats", {
        "cf-connecting-ip": "203.0.113.10",
      });
      expect(sixth.statusCode).toBe(429);

      // A different IP should still be allowed
      const otherIp = await openSseConnection(port, "/api/liveStats", {
        "cf-connecting-ip": "203.0.113.11",
      });
      expect(otherIp.statusCode).toBe(200);
      openConnections.push(otherIp);

      // Disconnect one connection from 203.0.113.10 and wait for server cleanup
      const closedConn = openConnections.shift();
      closedConn.req.destroy();
      await new Promise((resolve) => setTimeout(resolve, 50));

      // Now a new connection from 203.0.113.10 should succeed again
      const replacement = await openSseConnection(port, "/api/liveStats", {
        "cf-connecting-ip": "203.0.113.10",
      });
      expect(replacement.statusCode).toBe(200);
      openConnections.push(replacement);
    } finally {
      for (const conn of openConnections) {
        conn.req.destroy();
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
      await stopTestServer(server);
    }
  });

  it("keys rateLimiters by cf-connecting-ip without express-rate-limit validation warnings", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    // Verify getClientIp handles IPv4, IPv6 subnet normalization, and req.ip fallback
    expect(
      getClientIp({
        headers: { "cf-connecting-ip": "198.51.100.42" },
        ip: "127.0.0.1",
      }),
    ).toBe("198.51.100.42");
    expect(
      getClientIp({
        headers: { "cf-connecting-ip": "2001:db8:abcd:1234::1" },
        ip: "127.0.0.1",
      }),
    ).toBe("2001:db8:abcd:1200::/56");
    expect(getClientIp({ headers: {}, ip: "198.51.100.99" })).toBe(
      "198.51.100.99",
    );

    const app = express();
    app.set("trust proxy", 1);
    app.get("/limited", liveStatsLimiter, (req, res) => {
      res.status(200).json({ ok: true });
    });
    const { server, baseUrl } = await startTestServer(app);

    try {
      // liveStatsLimiter allows 10 requests per minute per IP
      for (let i = 0; i < 10; i++) {
        const res = await fetch(`${baseUrl}/limited`, {
          headers: { "cf-connecting-ip": "198.51.100.1" },
        });
        expect(res.status).toBe(200);
      }

      // 11th request from same cf-connecting-ip is rate-limited
      const blocked = await fetch(`${baseUrl}/limited`, {
        headers: { "cf-connecting-ip": "198.51.100.1" },
      });
      expect(blocked.status).toBe(429);

      // Different cf-connecting-ip is not rate-limited
      const allowed = await fetch(`${baseUrl}/limited`, {
        headers: { "cf-connecting-ip": "198.51.100.2" },
      });
      expect(allowed.status).toBe(200);

      // Verify no express-rate-limit validation warnings or errors were emitted
      const allLogs = [
        ...warnSpy.mock.calls.flat(),
        ...errorSpy.mock.calls.flat(),
      ].join(" ");
      expect(allLogs).not.toMatch(/ERR_ERL_|ValidationError|express-rate-limit/i);
    } finally {
      await stopTestServer(server);
    }
  });
});
