const express = require("express");
const { authenticate, dbContext, requireActiveSubscription, requirePermission } = require("../middleware");
const { asyncHandler, ApiError } = require("../lib/utils");

const router = express.Router();
router.use(authenticate(), dbContext(), requireActiveSubscription(), requirePermission("rapports"));

function periodToInterval(period) {
  if (period === "jour") return "1 day";
  if (period === "semaine") return "7 days";
  return "30 days"; // "mois" par défaut
}

router.get(
  "/daily",
  asyncHandler(async (req, res) => {
    const days = Math.min(90, Math.max(1, Number(req.query.days) || 30));
    const { rows } = await req.db.query(
      `SELECT date_trunc('day', d)::date AS date,
              COALESCE(SUM(s.total - s.remise), 0) AS total,
              COUNT(s.id) AS ventes
       FROM generate_series(now() - ($1::int - 1) * interval '1 day', now(), interval '1 day') d
       LEFT JOIN sales s ON s.tenant_id = $2 AND date_trunc('day', s.created_at) = date_trunc('day', d)
       GROUP BY date ORDER BY date ASC`,
      [days, req.auth.tenantId]
    );
    res.json(rows);
  })
);

router.get(
  "/summary",
  asyncHandler(async (req, res) => {
    const interval = periodToInterval(req.query.period);
    const { rows } = await req.db.query(
      `WITH periode AS (
         SELECT s.*, (
           SELECT COALESCE(SUM((si.prix_vente - si.prix_achat) * si.quantite), 0)
           FROM sale_items si WHERE si.sale_id = s.id
         ) AS marge
         FROM sales s
         WHERE s.tenant_id = $1 AND s.created_at >= now() - $2::interval
       )
       SELECT
         COALESCE(SUM(total - remise), 0) AS chiffre_affaires,
         COALESCE(SUM(marge - remise), 0) AS benefice,
         COUNT(*) AS nombre_ventes,
         CASE WHEN COUNT(*) > 0 THEN COALESCE(SUM(total - remise), 0) / COUNT(*) ELSE 0 END AS panier_moyen
       FROM periode`,
      [req.auth.tenantId, interval]
    );
    res.json(rows[0]);
  })
);

router.get(
  "/top-produits",
  asyncHandler(async (req, res) => {
    const interval = periodToInterval(req.query.period);
    const { rows } = await req.db.query(
      `SELECT si.nom_produit, SUM(si.quantite) AS quantite_vendue
       FROM sale_items si JOIN sales s ON s.id = si.sale_id
       WHERE s.tenant_id = $1 AND s.created_at >= now() - $2::interval
       GROUP BY si.nom_produit ORDER BY quantite_vendue DESC LIMIT 5`,
      [req.auth.tenantId, interval]
    );
    res.json(rows);
  })
);

router.get(
  "/marge-par-categorie",
  asyncHandler(async (req, res) => {
    const interval = periodToInterval(req.query.period);
    const { rows } = await req.db.query(
      `SELECT COALESCE(p.categorie, 'Autre') AS categorie,
              SUM((si.prix_vente - si.prix_achat) * si.quantite) AS marge
       FROM sale_items si
       JOIN sales s ON s.id = si.sale_id
       LEFT JOIN products p ON p.id = si.product_id
       WHERE s.tenant_id = $1 AND s.created_at >= now() - $2::interval
       GROUP BY categorie ORDER BY marge DESC`,
      [req.auth.tenantId, interval]
    );
    res.json(rows);
  })
);

router.get(
  "/export.csv",
  asyncHandler(async (req, res) => {
    const planRes = await req.db.query(
      `SELECT pl.export_active FROM subscriptions s JOIN plans pl ON pl.key = s.plan WHERE s.tenant_id = $1`,
      [req.auth.tenantId]
    );
    if (!planRes.rows[0]?.export_active) {
      throw new ApiError(402, "L'export Excel/PDF est disponible à partir du plan Standard.");
    }
    const interval = periodToInterval(req.query.period);
    const { rows } = await req.db.query(
      `SELECT s.created_at, s.total, s.remise, s.paiement_methode, s.operateur_mm
       FROM sales s WHERE s.tenant_id = $1 AND s.created_at >= now() - $2::interval
       ORDER BY s.created_at DESC`,
      [req.auth.tenantId, interval]
    );
    const header = "Date,Total,Remise,Paiement,Operateur\n";
    const body = rows
      .map((r) => [new Date(r.created_at).toLocaleString("fr-FR"), r.total, r.remise, r.paiement_methode, r.operateur_mm || ""].join(","))
      .join("\n");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="rapport_ventes.csv"`);
    res.send("\uFEFF" + header + body);
  })
);

module.exports = router;
