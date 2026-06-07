/**
 * app.js  –  Browser client
 * ──────────────────────────
 * Connects to the backend via Socket.io (WebSocket).
 * Loads the initial order list via REST, then applies live
 * patch / insert / delete operations as DB notifications arrive.
 *
 * Architecture:
 *   Socket.io  ─►  onOrderChange()  ─►  patchRow() / addRow() / removeRow()
 *   REST GET   ─►  renderTable()
 */

"use strict";

// ── State ─────────────────────────────────────────────────────────────────────
let allOrders  = [];   // master array (source of truth for filter + stats)
let activeFilter = "all";

// ── DOM references ────────────────────────────────────────────────────────────
const connPill    = document.getElementById("connPill");
const connDot     = document.getElementById("connDot");
const connLabel   = document.getElementById("connLabel");
const clientCount = document.getElementById("clientCount");
const eventLog    = document.getElementById("eventLog");
const ordersBody  = document.getElementById("ordersBody");
const orderForm   = document.getElementById("orderForm");
const submitBtn   = document.getElementById("submitBtn");
const toastContainer = document.getElementById("toastContainer");

// Stat elements
const statTotal     = document.getElementById("statTotal");
const statPending   = document.getElementById("statPending");
const statShipped   = document.getElementById("statShipped");
const statDelivered = document.getElementById("statDelivered");

// ── Socket.io connection ──────────────────────────────────────────────────────
const socket = io({ transports: ["websocket", "polling"] });

socket.on("connect", () => {
  setConnState("connected", "Connected");
  showToast("info", "📡", "Connected to live server");
});

socket.on("disconnect", (reason) => {
  setConnState("error", "Disconnected");
  showToast("error", "⚡", `Disconnected: ${reason}`);
});

socket.on("connect_error", () => {
  setConnState("error", "Connection error");
});

/**
 * order:change  –  the key real-time event.
 * Payload: { operation: 'INSERT'|'UPDATE'|'DELETE', table, data, timestamp }
 */
socket.on("order:change", (payload) => {
  console.log("[WS] order:change", payload);
  addLogEntry(payload);
  onOrderChange(payload);
});

// ── Connection state helpers ──────────────────────────────────────────────────
function setConnState(state, label) {
  connPill.className  = `conn-pill ${state}`;
  connDot.className   = `conn-dot ${state}`;
  connLabel.textContent = label;
}

// ── Fetch initial data ────────────────────────────────────────────────────────
async function fetchOrders() {
  try {
    const res  = await fetch("/api/orders");
    const json = await res.json();
    if (!json.success) throw new Error(json.error);
    allOrders = json.data;
    renderTable();
    updateStats();
  } catch (err) {
    console.error("fetchOrders:", err);
    showToast("error", "❌", "Failed to load orders");
    ordersBody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:var(--deleted);padding:24px">
      Failed to load orders. Is the server running?</td></tr>`;
  }
}

// ── Real-time change handler ──────────────────────────────────────────────────
function onOrderChange({ operation, data }) {
  if (operation === "INSERT") {
    allOrders.unshift(data);           // prepend newest
    addRow(data);
    showToast("success", "✅", `New order #${data.id} — ${data.customer_name}`);
  } else if (operation === "UPDATE") {
    const idx = allOrders.findIndex(o => o.id === data.id);
    if (idx !== -1) allOrders[idx] = data;
    else allOrders.unshift(data);
    updateRow(data);
    showToast("info", "🔄", `Order #${data.id} → ${data.status}`);
  } else if (operation === "DELETE") {
    allOrders = allOrders.filter(o => o.id !== data.id);
    removeRow(data.id);
    showToast("error", "🗑️", `Order #${data.id} deleted`);
  }
  updateStats();
}

// ── Table rendering ───────────────────────────────────────────────────────────
function renderTable() {
  const visible = activeFilter === "all"
    ? allOrders
    : allOrders.filter(o => o.status === activeFilter);

  if (visible.length === 0) {
    ordersBody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:32px">
      No orders${activeFilter !== "all" ? ` with status "${activeFilter}"` : ""}.</td></tr>`;
    return;
  }

  ordersBody.innerHTML = visible.map(o => rowHTML(o)).join("");
  attachRowListeners();
}

function rowHTML(o) {
  const statusIcons = { pending: "⏳", shipped: "🚚", delivered: "✅" };
  const nextStatus  = { pending: "shipped", shipped: "delivered", delivered: "pending" };
  const nextLabel   = { pending: "→ Ship", shipped: "→ Deliver", delivered: "→ Reset" };

  return `
  <tr id="row-${o.id}" data-id="${o.id}">
    <td class="col-id">#${o.id}</td>
    <td class="col-customer">${escHtml(o.customer_name)}</td>
    <td class="col-product">${escHtml(o.product_name)}</td>
    <td>
      <span class="status-badge ${o.status}">
        ${statusIcons[o.status] || ""} ${o.status}
      </span>
    </td>
    <td class="col-updated">${formatTime(o.updated_at)}</td>
    <td>
      <div class="col-actions">
        <button class="cycle-btn"
                data-id="${o.id}"
                data-next="${nextStatus[o.status]}"
                title="Advance status">
          ${nextLabel[o.status]}
        </button>
        <button class="action-btn delete" data-id="${o.id}" title="Delete order">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
            <path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/>
          </svg>
        </button>
      </div>
    </td>
  </tr>`;
}

function attachRowListeners() {
  ordersBody.querySelectorAll(".cycle-btn").forEach(btn => {
    btn.addEventListener("click", () => cycleStatus(btn.dataset.id, btn.dataset.next));
  });
  ordersBody.querySelectorAll(".action-btn.delete").forEach(btn => {
    btn.addEventListener("click", () => deleteOrder(btn.dataset.id));
  });
}

// Add a single row at the top (for INSERT)
function addRow(order) {
  if (activeFilter !== "all" && order.status !== activeFilter) return;
  const placeholder = ordersBody.querySelector("td[colspan]");
  if (placeholder) ordersBody.innerHTML = "";

  const tr = document.createElement("tr");
  tr.id      = `row-${order.id}`;
  tr.dataset.id = order.id;
  tr.innerHTML = rowHTML(order).replace(/^<tr[^>]*>/, "").replace(/<\/tr>$/, "");
  tr.className = "row-new";
  ordersBody.prepend(tr);
  attachRowListeners();
}

// Update existing row in-place (for UPDATE)
function updateRow(order) {
  const tr = document.getElementById(`row-${order.id}`);
  if (!tr) { renderTable(); return; }  // row may be filtered out; re-render

  const newHTML = document.createElement("tr");
  newHTML.innerHTML = rowHTML(order).replace(/^<tr[^>]*>/, "").replace(/<\/tr>$/, "");
  tr.innerHTML = newHTML.innerHTML;
  tr.className = "row-updated";
  attachRowListeners();
}

// Animate-out then remove (for DELETE)
function removeRow(id) {
  const tr = document.getElementById(`row-${id}`);
  if (!tr) return;
  tr.className = "row-deleted";
  setTimeout(() => {
    tr.remove();
    if (ordersBody.children.length === 0) renderTable();
  }, 600);
}

// ── Stats ─────────────────────────────────────────────────────────────────────
function updateStats() {
  statTotal.textContent     = allOrders.length;
  statPending.textContent   = allOrders.filter(o => o.status === "pending").length;
  statShipped.textContent   = allOrders.filter(o => o.status === "shipped").length;
  statDelivered.textContent = allOrders.filter(o => o.status === "delivered").length;
}

// ── Event Log ─────────────────────────────────────────────────────────────────
function addLogEntry({ operation, data, timestamp }) {
  const empty = eventLog.querySelector(".log-empty");
  if (empty) empty.remove();

  // Keep max 50 entries
  if (eventLog.children.length >= 50) eventLog.lastElementChild?.remove();

  const entry = document.createElement("div");
  entry.className = `log-entry ${operation}`;
  const t = timestamp ? new Date(timestamp) : new Date();
  const timeStr = t.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

  let text = "";
  if (operation === "INSERT") text = `<strong>#${data?.id}</strong> — ${escHtml(data?.customer_name)} added`;
  if (operation === "UPDATE") text = `<strong>#${data?.id}</strong> status → <strong>${data?.status}</strong>`;
  if (operation === "DELETE") text = `<strong>#${data?.id}</strong> deleted`;

  entry.innerHTML = `
    <span class="log-op">${operation}</span>
    <span class="log-text">${text}</span>
    <span class="log-time">${timeStr}</span>`;

  eventLog.prepend(entry);
}

// ── Form submit: POST /api/orders ─────────────────────────────────────────────
orderForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const customer_name = document.getElementById("customerName").value.trim();
  const product_name  = document.getElementById("productName").value.trim();
  const status        = document.getElementById("orderStatus").value;

  if (!customer_name || !product_name) {
    showToast("error", "⚠️", "Please fill in all fields");
    return;
  }

  submitBtn.disabled = true;
  submitBtn.querySelector("span").textContent = "Adding…";

  try {
    const res  = await fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ customer_name, product_name, status }),
    });
    const json = await res.json();
    if (!json.success) throw new Error(json.error);
    orderForm.reset();
  } catch (err) {
    showToast("error", "❌", err.message);
  } finally {
    submitBtn.disabled = false;
    submitBtn.querySelector("span").textContent = "Add Order";
  }
});

// ── Status cycle: PATCH /api/orders/:id ──────────────────────────────────────
async function cycleStatus(id, nextStatus) {
  try {
    const res  = await fetch(`/api/orders/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: nextStatus }),
    });
    const json = await res.json();
    if (!json.success) throw new Error(json.error);
  } catch (err) {
    showToast("error", "❌", err.message);
  }
}

// ── Delete: DELETE /api/orders/:id ───────────────────────────────────────────
async function deleteOrder(id) {
  try {
    const res  = await fetch(`/api/orders/${id}`, { method: "DELETE" });
    const json = await res.json();
    if (!json.success) throw new Error(json.error);
  } catch (err) {
    showToast("error", "❌", err.message);
  }
}

// ── Filter buttons ────────────────────────────────────────────────────────────
document.querySelectorAll(".filter-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".filter-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    activeFilter = btn.dataset.filter;
    renderTable();
  });
});

// ── Toast helper ──────────────────────────────────────────────────────────────
function showToast(type, icon, message) {
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.innerHTML = `<span class="toast-icon">${icon}</span><span class="toast-msg">${escHtml(message)}</span>`;
  toastContainer.prepend(toast);

  setTimeout(() => {
    toast.classList.add("fade-out");
    setTimeout(() => toast.remove(), 300);
  }, 3500);
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function escHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatTime(ts) {
  if (!ts) return "—";
  const d = new Date(ts);
  return d.toLocaleString([], {
    month: "short", day: "numeric",
    hour: "2-digit", minute: "2-digit"
  });
}

// ── Init ──────────────────────────────────────────────────────────────────────
fetchOrders();
