const express = require("express");
const { z } = require("zod");
const { authenticate, dbContext, requireActiveSubscription, requirePermission } = require("../middleware");
const { asyncHandler, ApiError, validate } = require("../lib/utils");

const router = express.Router();
router.use(authenticate(), dbContext(), requireActiveSubscription(), requirePermission("ventes"));

/** La gestion des clients est réservée aux plans Standard et Premium. */
async function requireClientsModule(req, res, next) {
  const { rows } = await req.db.query(
    `SELECT pl.clients_module FROM subscriptions s JOIN plans pl ON pl.key = s.plan WHERE s.tenant_id = $1`,
    [req.auth.tenantId]
  );
  if (!rows[0]?.clients_module) {
    return next(new ApiError(402, "La gestion des clients est disponible à partir du plan Standard."));
  }
  next();
}
router.use(requireClientsModule);

router.get(
  "/",
  asyncHandler(async (req, res) => {
    const { rows } = await req.db.query("SELECT * FROM clients WHERE tenant_id = $1 ORDER BY nom ASC", [req.auth.tenantId]);
    res.json(rows);
  })
);

router.get(
  "/:id/sales",
  asyncHandler(async (req, res) => {
    const { rows } = await req.db.query(
      "SELECT * FROM sales WHERE client_id = $1 AND tenant_id = $2 ORDER BY created_at DESC",
      [req.params.id, req.auth.tenantId]
    );
    res.json(rows);
  })
);

const clientSchema = z.object({
  nom: z.string().min(1, "Le nom est requis."),
  telephone: z.string().optional().default(""),
  adresse: z.string().optional().default(""),
});

router.post(
  "/",
  asyncHandler(async (req, res) => {
    const d = validate(clientSchema, req.body);
    const { rows } = await req.db.query(
      "INSERT INTO clients (tenant_id, nom, telephone, adresse) VALUES ($1,$2,$3,$4) RETURNING *",
      [req.auth.tenantId, d.nom, d.telephone, d.adresse]
    );
    res.status(201).json(rows[0]);
  })
);

router.put(
  "/:id",
  asyncHandler(async (req, res) => {
    const d = validate(clientSchema, req.body);
    const { rows } = await req.db.query(
      "UPDATE clients SET nom=$1, telephone=$2, adresse=$3 WHERE id=$4 AND tenant_id=$5 RETURNING *",
      [d.nom, d.telephone, d.adresse, req.params.id, req.auth.tenantId]
    );
    if (!rows.length) throw new ApiError(404, "Client introuvable.");
    res.json(rows[0]);
  })
);

router.post(
  "/:id/regler-credit",
  asyncHandler(async (req, res) => {
    const { rows } = await req.db.query(
      "UPDATE clients SET credit_solde = 0 WHERE id = $1 AND tenant_id = $2 RETURNING *",
      [req.params.id, req.auth.tenantId]
    );
    if (!rows.length) throw new ApiError(404, "Client introuvable.");
    res.json(rows[0]);
  })
);

router.delete(
  "/:id",
  asyncHandler(async (req, res) => {
    const { rowCount } = await req.db.query("DELETE FROM clients WHERE id = $1 AND tenant_id = $2", [req.params.id, req.auth.tenantId]);
    if (!rowCount) throw new ApiError(404, "Client introuvable.");
    res.status(204).send();
  })
);

module.exports = router;
