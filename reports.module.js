const express = require("express");
const { z } = require("zod");
const { authenticate, dbContext, requireActiveSubscription, requirePermission } = require("../middleware");
const { asyncHandler, ApiError, validate } = require("../lib/utils");

const router = express.Router();
router.use(authenticate(), dbContext(), requireActiveSubscription(), requirePermission("stock"));

router.get(
  "/",
  asyncHandler(async (req, res) => {
    const { rows } = await req.db.query("SELECT * FROM suppliers WHERE tenant_id = $1 ORDER BY nom ASC", [req.auth.tenantId]);
    const withHistory = await Promise.all(
      rows.map(async (s) => {
        const h = await req.db.query("SELECT * FROM supplier_purchases WHERE supplier_id = $1 ORDER BY date DESC", [s.id]);
        return { ...s, historique: h.rows };
      })
    );
    res.json(withHistory);
  })
);

const supplierSchema = z.object({
  nom: z.string().min(1, "Le nom est requis."),
  telephone: z.string().optional().default(""),
  produitsFournis: z.string().optional().default(""),
});

router.post(
  "/",
  asyncHandler(async (req, res) => {
    const d = validate(supplierSchema, req.body);
    const { rows } = await req.db.query(
      "INSERT INTO suppliers (tenant_id, nom, telephone, produits_fournis) VALUES ($1,$2,$3,$4) RETURNING *",
      [req.auth.tenantId, d.nom, d.telephone, d.produitsFournis]
    );
    res.status(201).json(rows[0]);
  })
);

const purchaseSchema = z.object({
  description: z.string().optional().default(""),
  montant: z.number().nonnegative(),
});

router.post(
  "/:id/achats",
  asyncHandler(async (req, res) => {
    const d = validate(purchaseSchema, req.body);
    const supplier = await req.db.query("SELECT id FROM suppliers WHERE id = $1 AND tenant_id = $2", [req.params.id, req.auth.tenantId]);
    if (!supplier.rows.length) throw new ApiError(404, "Fournisseur introuvable.");
    const { rows } = await req.db.query(
      "INSERT INTO supplier_purchases (tenant_id, supplier_id, description, montant) VALUES ($1,$2,$3,$4) RETURNING *",
      [req.auth.tenantId, req.params.id, d.description, d.montant]
    );
    res.status(201).json(rows[0]);
  })
);

router.delete(
  "/:id",
  asyncHandler(async (req, res) => {
    const { rowCount } = await req.db.query("DELETE FROM suppliers WHERE id = $1 AND tenant_id = $2", [req.params.id, req.auth.tenantId]);
    if (!rowCount) throw new ApiError(404, "Fournisseur introuvable.");
    res.status(204).send();
  })
);

module.exports = router;
