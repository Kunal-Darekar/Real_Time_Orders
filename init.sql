-- ============================================================
-- Schema: orders table
-- ============================================================
CREATE TABLE IF NOT EXISTS orders (
    id            SERIAL PRIMARY KEY,
    customer_name VARCHAR(255)  NOT NULL,
    product_name  VARCHAR(255)  NOT NULL,
    status        VARCHAR(50)   NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'shipped', 'delivered')),
    updated_at    TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

-- ============================================================
-- Trigger function: fires on INSERT / UPDATE / DELETE
-- Sends a JSON payload via pg_notify on channel 'orders_changes'
-- ============================================================
CREATE OR REPLACE FUNCTION notify_orders_change()
RETURNS TRIGGER AS $$
DECLARE
    payload JSON;
    record_data JSON;
BEGIN
    -- Build the row data based on operation type
    IF (TG_OP = 'DELETE') THEN
        record_data := row_to_json(OLD);
    ELSE
        -- For INSERT and UPDATE, stamp updated_at
        NEW.updated_at := NOW();
        record_data := row_to_json(NEW);
    END IF;

    payload := json_build_object(
        'operation', TG_OP,       -- 'INSERT' | 'UPDATE' | 'DELETE'
        'table',     TG_TABLE_NAME,
        'data',      record_data,
        'timestamp', extract(epoch from now()) * 1000
    );

    -- Notify all listeners on the channel
    PERFORM pg_notify('orders_changes', payload::text);

    IF (TG_OP = 'DELETE') THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Attach trigger to the orders table
DROP TRIGGER IF EXISTS orders_change_trigger ON orders;
CREATE TRIGGER orders_change_trigger
AFTER INSERT OR UPDATE OR DELETE ON orders
FOR EACH ROW EXECUTE FUNCTION notify_orders_change();

-- ============================================================
-- Seed data: a few initial orders so the UI is not empty
-- ============================================================
INSERT INTO orders (customer_name, product_name, status) VALUES
    ('kunal Darekar',  'MacBook Pro 14"',   'delivered'),
    ('kishor darekar',   'Sony WH-1000XM5',   'shipped'),
    ('ram kadr', 'iPad Air 5th Gen',   'pending'),
    ('kishan Lee',      'Samsung 4K Monitor', 'pending'),
    ('rina Chen',       'Logitech MX Master', 'shipped');
