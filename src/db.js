/**
 * db.js
 * ─────
 * Manages two PostgreSQL connections:
 *   1. `pool`       – standard connection pool for queries (REST API)
 *   2. `listenClient` – a dedicated, persistent client used exclusively
 *                      for LISTEN/NOTIFY so it is never returned to the pool.
 *
 * Why a dedicated client for LISTEN?
 *   The pg library requires a single long-lived connection to receive
 *   async notifications. Connection pools recycle connections and would
 *   break the LISTEN subscription.
 */

"use strict";

const { Pool, Client } = require("pg");

// ── Connection config (injected via environment variables) ────────────────────
const dbConfig = {
  host:     process.env.DB_HOST     || "localhost",
  port:     parseInt(process.env.DB_PORT || "5432", 10),
  user:     process.env.DB_USER     || "orders_user",
  password: process.env.DB_PASSWORD || "orders_pass",
  database: process.env.DB_NAME     || "orders_db",
};

// ── Pool: used for all normal queries (GET /orders, mutations, etc.) ──────────
const pool = new Pool({
  ...dbConfig,
  max:              10,   // max simultaneous connections
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

pool.on("error", (err) => {
  console.error("[DB Pool] Unexpected error on idle client:", err.message);
});

// ── listenClient: dedicated connection for LISTEN/NOTIFY ──────────────────────
let listenClient = null;

/**
 * connectListenClient
 * Establishes the LISTEN client with automatic reconnection on failure.
 *
 * @param {Function} onNotification  – callback(payload: Object) called on each NOTIFY
 * @param {string}   channel         – PostgreSQL channel name (e.g. 'orders_changes')
 */
async function connectListenClient(onNotification, channel = "orders_changes") {
  listenClient = new Client(dbConfig);

  listenClient.on("error", (err) => {
    console.error("[LISTEN Client] Connection error:", err.message);
    // Reconnect after a short delay
    setTimeout(() => connectListenClient(onNotification, channel), 5000);
  });

  listenClient.on("end", () => {
    console.warn("[LISTEN Client] Connection ended — reconnecting in 5s…");
    setTimeout(() => connectListenClient(onNotification, channel), 5000);
  });

  try {
    await listenClient.connect();
    await listenClient.query(`LISTEN ${channel}`);
    console.log(`[LISTEN Client] Listening on channel "${channel}"`);

    // Wire the notification handler
    listenClient.on("notification", (msg) => {
      try {
        const payload = JSON.parse(msg.payload);
        onNotification(payload);
      } catch (parseErr) {
        console.error("[LISTEN Client] Failed to parse notification:", parseErr.message);
      }
    });
  } catch (err) {
    console.error("[LISTEN Client] Failed to connect:", err.message, "— retrying in 5s…");
    setTimeout(() => connectListenClient(onNotification, channel), 5000);
  }
}

module.exports = { pool, connectListenClient };
