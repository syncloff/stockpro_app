const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const rateLimit = require("express-rate-limit");
const path = require("path");

const routes = require("./routes");
const { errorHandler } = require("./middleware");

const app = express();

app.use(
  helmet({
    contentSecurityPolicy: false, // simplifie l'hébergement du site statique fourni (public/) sans configuration CSP supplémentaire
  })
);
app.use(
  cors({
    origin: process.env.CORS_ORIGIN || "*",
    credentials: true,
  })
);
app.use(express.json({ limit: "1mb" }));
app.use(morgan(process.env.NODE_ENV === "production" ? "combined" : "dev"));

// Limite de débit globale (protège contre les abus / attaques par force brute).
app.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 600,
    standardHeaders: true,
    legacyHeaders: false,
  })
);
// Limite plus stricte spécifiquement sur la connexion (anti brute-force).
app.use(
  "/api/auth/login",
  rateLimit({ windowMs: 15 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false })
);

app.get("/health", (req, res) => res.json({ ok: true, service: "stockpro-afrique-backend" }));

app.use("/api", routes);

// --- Site web autonome (frontend), servi directement par cette même API ---
// Permet d'avoir une seule adresse pour tout (pas de second hébergement à configurer).
const PUBLIC_DIR = path.join(__dirname, "..", "public");
app.use(express.static(PUBLIC_DIR));
app.get(/^\/(?!api).*/, (req, res) => res.sendFile(path.join(PUBLIC_DIR, "index.html")));

app.use((req, res) => res.status(404).json({ error: true, message: "Route introuvable." }));
app.use(errorHandler);

module.exports = app;
