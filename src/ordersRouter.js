/**
 * ordersRouter.js
 * ───────────────
 * REST API for the orders table.
 * Provides full CRUD so the browser dashboard can trigger DB changes
 * and watch them propagate in real-time via WebSocket.
 */

"use strict";

const express = require("express");
const { pool } = require("./db");

const router = express.Router();

// ── GET /api/orders ───────────────────────────────────────────────────────────
// Returns all orders sorted by most recently updated.
router.get("/", async (req, res) => {
  try {
    const { rows } = await pool.query(
      "SELECT * FROM orders ORDER BY updated_at DESC"
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error("[GET /orders]", err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ── POST /api/orders ──────────────────────────────────────────────────────────
// Creates a new order. The DB trigger fires → NOTIFY → WebSocket broadcast.
router.post("/", async (req, res) => {
  const { customer_name, product_name, status = "pending" } = req.body;

  if (!customer_name || !product_name) {
    return res
      .status(400)
      .json({ success: false, error: "customer_name and product_name are required." });
  }

  const allowed = ["pending", "shipped", "delivered"];
  if (!allowed.includes(status)) {
    return res
      .status(400)
      .json({ success: false, error: `status must be one of: ${allowed.join(", ")}` });
  }

  try {
    const { rows } = await pool.query(
      `INSERT INTO orders (customer_name, product_name, status)
       VALUES ($1, $2, $3) RETURNING *`,
      [customer_name, product_name, status]
    );
    res.status(201).json({ success: true, data: rows[0] });
  } catch (err) {
    console.error("[POST /orders]", err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ── PATCH /api/orders/:id ─────────────────────────────────────────────────────
// Updates an order's status (and/or other fields).
router.patch("/:id", async (req, res) => {
  const { id } = req.params;
  const { customer_name, product_name, status } = req.body;

  const allowed = ["pending", "shipped", "delivered"];
  if (status && !allowed.includes(status)) {
    return res
      .status(400)
      .json({ success: false, error: `status must be one of: ${allowed.join(", ")}` });
  }

  try {
    const { rows } = await pool.query(
      `UPDATE orders
       SET customer_name = COALESCE($1, customer_name),
           product_name  = COALESCE($2, product_name),
           status        = COALESCE($3, status),
           updated_at    = NOW()
       WHERE id = $4
       RETURNING *`,
      [customer_name || null, product_name || null, status || null, id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ success: false, error: "Order not found." });
    }
    res.json({ success: true, data: rows[0] });
  } catch (err) {
    console.error("[PATCH /orders/:id]", err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ── DELETE /api/orders/:id ────────────────────────────────────────────────────
// Deletes an order. The DB trigger fires → NOTIFY → WebSocket broadcast.
router.delete("/:id", async (req, res) => {
  const { id } = req.params;
  try {
    const { rows } = await pool.query(
      "DELETE FROM orders WHERE id = $1 RETURNING *",
      [id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ success: false, error: "Order not found." });
    }
    res.json({ success: true, data: rows[0] });
  } catch (err) {
    console.error("[DELETE /orders/:id]", err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
