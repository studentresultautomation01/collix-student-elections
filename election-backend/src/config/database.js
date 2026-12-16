/**
 * One MySQL pool for the election app, as the least-privilege user election_app.
 * Default database = collix_elections; Collix is reached only through the views in config/collix.js.
 * Read-only queries survive a dropped connection (dbResilience); writes and transactions are never retried.
 */
const dns = require("dns");
dns.setDefaultResultOrder("ipv4first");
const fs = require("fs");
const path = require("path");
const mysql = require("mysql2/promise");
require("./env");

let ssl;
if (process.env.DB_SSL === "true") {
  const caPath = path.resolve(process.env.DB_CA_PATH || path.join(__dirname, "..", "..", "aiven-ca.pem"));
  if (!fs.existsSync(caPath)) throw new Error("Database CA certificate not found (set DB_CA_PATH).");
  ssl = { ca: fs.readFileSync(caPath), rejectUnauthorized: true, servername: process.env.DB_HOST };
} else if (!/^(127\.0\.0\.1|localhost)$/.test(process.env.DB_HOST)) {
  console.warn("[security] DB_SSL is not \"true\": the database connection is NOT encrypted.");
}

const LIMIT = Math.max(Number(process.env.DB_POOL_LIMIT) || 10, 2);
const raw = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  ssl,
  waitForConnections: true,
  connectionLimit: LIMIT,
  maxIdle: Math.min(4, LIMIT - 1),
  idleTimeout: 30 * 60 * 1000,
  queueLimit: 0,
  enableKeepAlive: true,
  keepAliveInitialDelay: 10000,
  dateStrings: true,
  connectTimeout: Number(process.env.DB_CONNECT_TIMEOUT_MS) || 8000
});
// every time value is read and written in UTC
raw.on("connection", c => { c.query("SET time_zone = '+00:00'", () => {}); });

const pool = require("./dbResilience").wrapPool(raw);
const WARM = Math.max(Number(process.env.DB_POOL_WARM ?? 2), 0);
if (WARM) setImmediate(() => pool.warm(WARM).catch(() => {}));
if (WARM) setInterval(() => pool.warm(WARM).catch(() => {}), 4 * 60 * 1000).unref();

console.log("[database] connected as a least-privilege user; database:", process.env.DB_NAME, "· SSL:", process.env.DB_SSL === "true");
module.exports = pool;
