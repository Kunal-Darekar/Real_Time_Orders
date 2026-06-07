# OrderStream — Real-time Order Notification System

A production-style backend service that pushes **live database changes** to all connected clients
the instant they happen — no polling required.

---

## 🏗️ Architecture Overview

```
┌──────────────────────────────────────────────────────────────────┐
│                         PostgreSQL                               │
│  orders table  ──► AFTER INSERT/UPDATE/DELETE TRIGGER            │
│                         │                                        │
│                  pg_notify('orders_changes', JSON payload)       │
└──────────────────────────────┬───────────────────────────────────┘
                               │  async LISTEN (persistent connection)
┌──────────────────────────────▼───────────────────────────────────┐
│                       Node.js Backend                            │
│                                                                  │
│  ┌─────────────┐   listenClient.on('notification')               │
│  │  LISTEN     │──────────────────────────────────┐              │
│  │  Client     │                                  ▼              │
│  └─────────────┘                        io.emit('order:change')  │
│                                                  │               │
│  ┌─────────────┐   REST API (Express)            │               │
│  │  Pool       │   GET / POST / PATCH / DELETE   │               │
│  └─────────────┘                                 │               │
└─────────────────────────────────────────────────┬───────────────┘
                                                  │  WebSocket (Socket.io)
┌─────────────────────────────────────────────────▼───────────────┐
│              Browser Dashboard (HTML + JS)                       │
│  - Renders live order table                                      │
│  - Highlights changed rows with animation                        │
│  - Shows event log + stat counters in real time                  │
└──────────────────────────────────────────────────────────────────┘
```

---

## 💡 Why This Approach?

### PostgreSQL `LISTEN / NOTIFY` (not polling!)

The core of the system is PostgreSQL's built-in async notification mechanism:

1. A **database trigger** fires on every `INSERT`, `UPDATE`, or `DELETE` on the `orders` table.
2. The trigger calls `pg_notify('orders_changes', payload::text)` — emitting a JSON message on a named channel.
3. The Node.js server holds a **single dedicated `LISTEN` connection** that receives these messages instantly.
4. The server then broadcasts the payload to all browser clients over **WebSocket**.

**Why not polling?**

| Approach | Latency | DB load | Complexity |
|---|---|---|---|
| Polling (every 1s) | ~1 s | High (constant queries) | Simple |
| Long polling | ~1 s | Medium | Moderate |
| **LISTEN/NOTIFY + WS** ✅ | **~5 ms** | **Zero overhead** | Moderate |

### WebSockets (Socket.io)

Socket.io provides the real-time channel from server to browsers. It:
- Automatically negotiates the best transport (WebSocket → polling fallback)
- Handles reconnection transparently
- Allows broadcasting to all connected clients with a single `io.emit()`

---

## 📁 Project Structure

```
realtime-orders/
├── docker-compose.yml      # PostgreSQL + Node.js containers
├── Dockerfile              # Node.js image definition
├── init.sql                # DB schema, trigger function, seed data
├── package.json
├── src/
│   ├── index.js            # Entry point: Express + Socket.io + bootstrap
│   ├── db.js               # PG pool (queries) + dedicated LISTEN client
│   └── ordersRouter.js     # REST CRUD: GET / POST / PATCH / DELETE
└── public/
    ├── index.html          # Browser dashboard
    ├── style.css           # Dark glassmorphism UI
    └── app.js              # Socket.io client + live DOM updates
```

---

## 🚀 How to Run

### Prerequisites
- [Docker](https://docs.docker.com/get-docker/) and [Docker Compose](https://docs.docker.com/compose/install/) installed

### 1. Clone / enter the project

```bash
cd realtime-orders
```

### 2. Start everything with Docker Compose

```bash
docker compose up --build
```

This will:
- Pull the `postgres:16-alpine` image and start the database
- Run `init.sql` automatically (creates the `orders` table, trigger, and seed data)
- Build and start the Node.js backend
- Expose the app on **http://localhost:3000**

### 3. Open the dashboard

```
http://localhost:3000
```

You will see the live order table pre-populated with seed data and a connection status indicator in the top-right corner.

### 4. Trigger real-time updates

**From the UI:**
- Fill in the form (left sidebar) and click **Add Order** → watch the row appear instantly
- Click **→ Ship** / **→ Deliver** on any row to cycle its status → the badge updates in real time
- Click the 🗑️ button → the row animates out in real-time

**From the terminal (raw SQL):**
```bash
# Open a psql shell inside the container
docker exec -it orders_db psql -U orders_user -d orders_db

# Insert a new order
INSERT INTO orders (customer_name, product_name, status)
VALUES ('Test User', 'Raspberry Pi 5', 'pending');

# Update status
UPDATE orders SET status = 'shipped' WHERE id = 1;

# Delete
DELETE FROM orders WHERE id = 2;
```

Every SQL command above fires the trigger and updates ALL open browser tabs simultaneously.

---

## 🔌 REST API Reference

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/orders` | List all orders |
| `POST` | `/api/orders` | Create a new order |
| `PATCH` | `/api/orders/:id` | Update customer, product, or status |
| `DELETE` | `/api/orders/:id` | Delete an order |
| `GET` | `/health` | Health check (DB ping + uptime) |

**POST / PATCH body (JSON):**
```json
{
  "customer_name": "Jane Doe",
  "product_name":  "AirPods Pro",
  "status":        "pending"
}
```

---

## ⚙️ Configuration (Environment Variables)

| Variable | Default | Description |
|----------|---------|-------------|
| `DB_HOST` | `localhost` | PostgreSQL host |
| `DB_PORT` | `5432` | PostgreSQL port |
| `DB_USER` | `orders_user` | PostgreSQL username |
| `DB_PASSWORD` | `orders_pass` | PostgreSQL password |
| `DB_NAME` | `orders_db` | PostgreSQL database |
| `PORT` | `3000` | HTTP server port |

---

## 📈 Scalability Considerations

| Concern | Current Design | Horizontal Scale Path |
|---------|---------------|----------------------|
| **DB notifications** | 1 LISTEN client per process | Each process has its own LISTEN client — works fine |
| **WebSocket broadcast** | `io.emit()` — local process only | Add `socket.io-redis` adapter → shared pub/sub across N nodes |
| **DB connections** | `pg.Pool` (max 10) | Increase pool size or add PgBouncer |
| **Payload size** | Full row JSON per event | Add column-level diffing in trigger to send only changed fields |

---

## 🛑 Stopping

```bash
docker compose down          # stop containers (data preserved)
docker compose down -v       # stop containers AND wipe DB volume
```
