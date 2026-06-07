/**
 * index.js  —  Application Entry Point
 * ─────────────────────────────────────
 * Wires together:
 *   • Express   – serves the REST API and static client files
 *   • Socket.io – pushes real-time events to connected browsers
 *   • db.js     – PostgreSQL pool (queries) + LISTEN client (notifications)
 *
 * Data-flow diagram:
 *
 *   DB change (INSERT/UPDATE/DELETE)
 *       │
 *       ▼
 *   PostgreSQL TRIGGER  →  pg_notify('orders_changes', payload)
 *       │
 *       ▼
 *   listenClient.on('notification')        ← persistent PG connection
 *       │
 *       ▼
 *   io.emit('order:change', payload)       ← Socket.io broadcast
 *       │
 *       ▼
 *   All connected browser clients          ← WebSocket
 */

"use strict";

const express    = require("express");
const http       = require("http");
const path       = require("path");
const cors       = require("cors");
const { Server } = require("socket.io");

const { pool, connectListenClient } = require("./db");
const ordersRouter = require("./ordersRouter");

// ── Express + HTTP server ─────────────────────────────────────────────────────
const app    = express();
const server = http.createServer(app);

// ── Socket.io ─────────────────────────────────────────────────────────────────
const io = new Server(server, {
  cors: { origin: "*", methods: ["GET", "POST"] },
});

// ── Middleware ────────────────────────────────────────────────────────────────
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "../public")));

// ── REST API ──────────────────────────────────────────────────────────────────
app.use("/api/orders", ordersRouter);

// Health-check endpoint (useful for Docker / load balancers)
app.get("/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok", db: "connected", uptime: process.uptime() });
  } catch {
    res.status(503).json({ status: "error", db: "disconnected" });
  }
});

// ── WebSocket events ──────────────────────────────────────────────────────────
io.on("connection", (socket) => {
  console.log(`[Socket.io] Client connected   — id: ${socket.id}  total: ${io.engine.clientsCount}`);

  socket.on("disconnect", (reason) => {
    console.log(`[Socket.io] Client disconnected — id: ${socket.id}  reason: ${reason}`);
  });
});

// ── PostgreSQL LISTEN → Socket.io broadcast ───────────────────────────────────
/**
 * This callback is invoked every time the PostgreSQL trigger fires.
 * It broadcasts the change payload to ALL connected WebSocket clients.
 *
 * Scalability note: in a multi-instance deployment each backend node
 * would have its own LISTEN client. To broadcast across all nodes you
 * can replace `io.emit` with a Redis-backed Socket.io adapter
 * (socket.io-redis), making the notification fan-out horizontally scalable.
 */
function handleDbNotification(payload) {
  console.log(
    `[NOTIFY] op=${payload.operation}  id=${payload.data?.id}  status=${payload.data?.status}`
  );
  io.emit("order:change", payload);   // push to every connected browser
}

// ── Bootstrap ─────────────────────────────────────────────────────────────────
const PORT = parseInt(process.env.PORT || "3000", 10);

async function bootstrap() {
  // Verify pool connectivity before starting
  try {
    await pool.query("SELECT 1");
    console.log("[DB Pool] Connected to PostgreSQL ✓");
  } catch (err) {
    console.error("[DB Pool] Could not connect:", err.message);
    process.exit(1);
  }

  // Start the LISTEN client
  await connectListenClient(handleDbNotification, "orders_changes");

  // Start HTTP + WebSocket server
  server.listen(PORT, () => {
    console.log(`\n  🚀  Server running at http://localhost:${PORT}`);
    console.log(`  📡  WebSocket ready  (Socket.io)`);
    console.log(`  🗄️   Listening on PostgreSQL channel "orders_changes"\n`);
  });
}

bootstrap().catch((err) => {
  console.error("Fatal bootstrap error:", err);
  process.exit(1);
});
