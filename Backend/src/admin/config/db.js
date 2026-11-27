import pg from "pg";

export function createAuthDatabase(config, { requireSafeTelemetry = false } = {}) {
  const pool = new pg.Pool({
    connectionString: config.databaseUrl,
    ssl: config.databaseTls ? { rejectUnauthorized: true } : false,
    max: 8,
    connectionTimeoutMillis: 3000,
    statement_timeout: 5000,
    idle_in_transaction_session_timeout: 5000,
    async onConnect(client) {
      if (!requireSafeTelemetry) return;
      const { rows: [logging] } = await client.query("SHOW log_parameter_max_length");
      if (logging.log_parameter_max_length !== "0") throw new Error("Unsafe Admin database logging configuration");
      await client.query("SET log_parameter_max_length_on_error = 0");
    },
  });
  pool.on("error", () => console.error("Admin authentication database connection error"));

  return {
    query: (sql, values) => pool.query(sql, values),
    async transaction(callback) {
      const client = await pool.connect();
      let discard = false;
      const onClientError = () => { discard = true; };
      client.on("error", onClientError);
      try {
        await client.query("BEGIN");
        const result = await callback(client);
        const commit = await client.query("COMMIT");
        if (commit.command !== "COMMIT") throw new Error("Admin transaction did not commit");
        return result;
      } catch (error) {
        try {
          await client.query("ROLLBACK");
        } catch {
          discard = true;
        }
        throw error;
      } finally {
        client.removeListener("error", onClientError);
        client.release(discard);
      }
    },
    close: () => pool.end(),
  };
}
