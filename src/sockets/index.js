const { Server } = require("socket.io");
const env = require("../config/env");
const logger = require("../utils/logger");
const { User } = require("../models");
const { verifyAccess } = require("../utils/tokens");
const hub = require("./hub");

/** Realtime: each authenticated socket joins its company room (org:<id>). Events: message:new, message:status, conversation:update, notification:new ... */
async function initSockets(httpServer) {
  const origins = [env.clientUrl, env.adminUrl, ...env.corsOrigins].filter(Boolean);
  const io = new Server(httpServer, { cors: { origin: origins, credentials: true }, path: "/socket.io", pingTimeout: 30000 });

  if (env.redisUrl) {
    try {
      const { createAdapter } = require("@socket.io/redis-adapter");
      const { createClient } = require("redis");
      const pub = createClient({ url: env.redisUrl });
      const sub = pub.duplicate();
      pub.on("error", (e) => logger.warn("[sockets] redis error", { error: e.message }));
      sub.on("error", () => {});
      await Promise.all([pub.connect(), sub.connect()]);
      io.adapter(createAdapter(pub, sub));
      logger.info("[sockets] Redis adapter enabled");
    } catch (err) {
      logger.warn("[sockets] Redis adapter unavailable, running single-instance", { error: err.message });
    }
  }

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token || (socket.handshake.headers.authorization || "").replace(/^Bearer\s+/i, "");
      if (!token) return next(new Error("unauthorized"));
      const p = verifyAccess(token);
      const user = await User.findById(p.sub).select("orgId isActive tokenVersion emailVerified").lean();
      if (!user || !user.isActive || !user.emailVerified || !user.orgId || (user.tokenVersion || 0) !== (p.tv || 0)) return next(new Error("unauthorized"));
      socket.data.userId = String(user._id);
      socket.data.orgId = String(user.orgId);
      return next();
    } catch {
      return next(new Error("unauthorized"));
    }
  });

  io.on("connection", (socket) => {
    socket.join(`org:${socket.data.orgId}`);
    socket.emit("ready", { orgId: socket.data.orgId });
  });

  hub.setIo(io);
  return io;
}

module.exports = initSockets;
