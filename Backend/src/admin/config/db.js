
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
               current_setting('log_parameter_max_length_on_error') AS error_parameters,
               current_setting('log_statement') AS statements
      `);

      if (
        logging.parameters !== "0" ||
        logging.error_parameters !== "0" ||
        logging.statements !== "none"
      ) {
        throw new Error("Unsafe Admin database logging configuration");
      }
    },
  });

  pool.on("error", () =>
    console.error("Admin authentication database connection error")
  );

  return {
    query: (sql, values) => pool.query(sql, values),

    async transaction(callback) {
      const client = await pool.connect();
      let discard = false;

      const onClientError = () => {
        discard = true;
      };

      client.on("error", onClientError);

      try {
        await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
        await client.query("SET LOCAL synchronous_commit = on");

        const result = await callback(client);

        try {
          const commit = await client.query("COMMIT");

          if (commit.command !== "COMMIT") {
            throw new Error("Admin transaction did not commit");
          }
        } catch (error) {
          discard = true;
          throw error;
        }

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
