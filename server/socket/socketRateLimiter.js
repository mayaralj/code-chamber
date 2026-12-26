// Per-IP concurrent connection limits and per-socket sliding-window event rate limiting

export const MAX_CONNECTIONS_PER_IP = 20;

export const EVENT_RATE_LIMITS = {
  "create-room": { max: 5, windowMs: 60_000 },
  "join-room": { max: 15, windowMs: 60_000 },
  "get-rooms": { max: 30, windowMs: 60_000 },
  "submit-code": { max: 20, windowMs: 60_000 },
  default: { max: 60, windowMs: 60_000 },
};

// Active concurrent connections per IP
const connectionsByIp = new Map();

// Per-socket sliding window timestamps: WeakMap<socket, Map<eventName, number[]>>
const socketEventWindows = new WeakMap();

export const isPlainObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export const getClientIp = (socket) => {
  const headers = socket?.handshake?.headers || {};
  const cfIp = headers["cf-connecting-ip"];
  if (typeof cfIp === "string" && cfIp.trim()) {
    return cfIp.trim();
  }

  const forwardedFor = headers["x-forwarded-for"];
  if (typeof forwardedFor === "string" && forwardedFor.trim()) {
    const firstIp = forwardedFor.split(",")[0].trim();
    if (firstIp) {
      return firstIp;
    }
  }

  return socket?.handshake?.address || "unknown";
};

export const trackConnection = (socket, maxPerIp = MAX_CONNECTIONS_PER_IP) => {
  const ip = getClientIp(socket);
  const current = connectionsByIp.get(ip) || 0;

  if (current >= maxPerIp) {
    return { allowed: false, ip, count: current };
  }

  const nextCount = current + 1;
  connectionsByIp.set(ip, nextCount);
  socket._rateLimitIp = ip;
  socket._rateLimitTracked = true;

  return { allowed: true, ip, count: nextCount };
};

export const releaseConnection = (socket) => {
  if (!socket || !socket._rateLimitTracked) {
    return;
  }

  socket._rateLimitTracked = false;
  const ip = socket._rateLimitIp;
  if (!ip) {
    return;
  }

  const current = connectionsByIp.get(ip) || 0;
  if (current <= 1) {
    connectionsByIp.delete(ip);
  } else {
    connectionsByIp.set(ip, current - 1);
  }
};

export const getConnectionCount = (ip) => connectionsByIp.get(ip) || 0;

export const resetConnectionCounts = () => {
  connectionsByIp.clear();
};

export const checkEventRateLimit = (
  socket,
  eventName,
  now = Date.now(),
  limits = EVENT_RATE_LIMITS,
) => {
  if (!socket || typeof socket !== "object") {
    return false;
  }

  const config = limits[eventName] || limits.default || EVENT_RATE_LIMITS.default;
  let eventMap = socketEventWindows.get(socket);
  if (!eventMap) {
    eventMap = new Map();
    socketEventWindows.set(socket, eventMap);
  }

  const windowStart = now - config.windowMs;
  const timestamps = eventMap.get(eventName) || [];
  const recent = timestamps.filter((ts) => ts > windowStart);

  if (recent.length >= config.max) {
    eventMap.set(eventName, recent);
    return false;
  }

  recent.push(now);
  eventMap.set(eventName, recent);
  return true;
};

export const clearSocketRateLimit = (socket) => {
  if (socket && typeof socket === "object") {
    socketEventWindows.delete(socket);
  }
};
