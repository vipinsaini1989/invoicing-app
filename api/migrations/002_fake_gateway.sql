-- Stands in for the payment provider's own database. Only src/gateway.ts may touch it.
CREATE SCHEMA fake_gateway;
CREATE TABLE fake_gateway.orders (
  order_id text PRIMARY KEY,
  receipt text NOT NULL UNIQUE,
  amount bigint NOT NULL,
  payment_id text UNIQUE,
  method text
);
