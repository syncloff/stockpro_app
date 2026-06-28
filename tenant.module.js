const express = require("express");
const { z } = require("zod");
const { authenticate, dbContext, requireRole } = require("../middleware");
const { asyncHandler, ApiError, validate } = require("../lib/utils");

const router = express.Router();
router.use(authenticate(), dbContext(), requireRole("superadmin"));

router.get(
  "/tenants",
  asyncHandler(async (req, res) => {
    const { rows } = await req.db.query(
      `SELECT t.*, s.plan, s.status AS subscription_status, s.expiry,
              pl.prix_fcfa,
              COALESCE((SELECT SUM(sa.total - sa.remise) FROM sales sa WHERE sa.tenant_id = t.id), 0) AS chiffre_affaires,
              (SELECT COUNT(*) FROM products p WHERE p.tenant_id = t.id) AS nb_produits
       FROM tenants t
       LEFT JOIN subscriptions s ON s.tenant_id = t.id
       LEFT JOIN plans pl ON pl.key = s.plan
       ORDER BY t.created_at DESC`
    );
    res.json(rows);
  })
);

router.get(
  "/mrr-history",
  asyncHandler(async (req, res) => {
    const { rows } = await req.db.query(
      `SELECT to_char(date_trunc('month', m), 'YYYY-MM') AS mois,
              COALESCE(SUM(p.montant), 0) AS montant
       FROM generate_series(date_trunc('month', now()) - interval '5 months', date_trunc('month', now()), interval '1 month') m
       LEFT JOIN payments p ON p.statut = 'confirme' AND date_trunc('month', p.created_at) = date_trunc('month', m)
       GROUP BY mois ORDER BY mois ASC`
    );
    res.json(rows);
  })
);

router.get(
  "/stats",
  asyncHandler(async (req, res) => {
    const { rows } = await req.db.query(
      `SELECT
         (SELECT COUNT(*) FROM tenants) AS total_commerces,
         (SELECT COUNT(*) FROM subscriptions WHERE status = 'actif') AS actifs,
         (SELECT COUNT(*) FROM subscriptions WHERE status = 'expire') AS expires,
         (SELECT COUNT(*) FROM subscriptions WHERE status = 'suspendu') AS suspendus,
         (SELECT COALESCE(SUM(pl.prix_fcfa), 0) FROM subscriptions s JOIN plans pl ON pl.key = s.plan WHERE s.status = 'actif') AS mrr`
    );
    res.json(rows[0]);
  })
);

router.patch(
  "/tenants/:id/suspend",
  asyncHandler(async (req, res) => {
    const { rows: current } = await req.db.query("SELECT status FROM subscriptions WHERE tenant_id = $1", [req.params.id]);
    if (!current.length) throw new ApiError(404, "Commerce introuvable.");
    const newStatus = current[0].status === "suspendu" ? "actif" : "suspendu";
    const { rows } = await req.db.query(
      "UPDATE subscriptions SET status = $1, updated_at = now() WHERE tenant_id = $2 RETURNING *",
      [newStatus, req.params.id]
    );
    res.json(rows[0]);
  })
);

const notifySchema = z.object({ message: z.string().min(1, "Le message ne peut pas être vide.") });

router.post(
  "/tenants/:id/notify",
  asyncHandler(async (req, res) => {
    const d = validate(notifySchema, req.body);
    const { rows } = await req.db.query(
      "INSERT INTO notifications (tenant_id, message, sent_by) VALUES ($1,$2,$3) RETURNING *",
      [req.params.id, d.message, req.auth.userId]
    );
    res.status(201).json(rows[0]);
  })
);

module.exports = router;
