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
      const { rows: [logging] } = await client.query(`
        SELECT current_setting('log_parameter_max_length') AS parameters,
               current_setting('log_parameter_max_length_on_error') AS error_parameters
      `);
      if (logging.parameters !== "0" || logging.error_parameters !== "0") {
        throw new Error("Unsafe Admin database logging configuration");
      }
    },
  });
  pool.on("error", () => console.error("Admin authentication database connection error"));

  return {
    query: (sql, values) => pool.query(sql, values),
    async transaction(callback) {
      const client = await pool.connect();
      let discard = false;
      try {
        await client.query("BEGIN");
        const result = await callback(client);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        try {
          await client.query("ROLLBACK");
        } catch {
          discard = true;
        }
        throw error;
      } finally {
        client.release(discard);
      }
    },
    close: () => pool.end(),
  };
}
