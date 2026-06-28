const { Pool } = require("pg");

if (!process.env.DATABASE_URL) {
  // eslint-disable-next-line no-console
  console.warn(
    "⚠️  DATABASE_URL n'est pas défini. Copiez .env.example en .env et configurez votre base de données."
  );
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 15,
  idleTimeoutMillis: 30000,
});

pool.on("error", (err) => {
  // eslint-disable-next-line no-console
  console.error("Erreur inattendue sur le pool PostgreSQL :", err.message);
});

module.exports = { pool };
