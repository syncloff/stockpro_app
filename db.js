const express = require("express");
const { z } = require("zod");
const { authenticate, dbContext, requireRole } = require("../middleware");
const { asyncHandler, validate } = require("../lib/utils");

const router = express.Router();
router.use(authenticate(), dbContext());

router.get(
  "/",
  asyncHandler(async (req, res) => {
    const { rows } = await req.db.query("SELECT * FROM tenants WHERE id = $1", [req.auth.tenantId]);
    res.json(rows[0] || null);
  })
);

const updateSchema = z.object({
  nom: z.string().min(2).optional(),
  logoUrl: z.string().url().optional().or(z.literal("")),
  adresse: z.string().optional(),
  ville: z.string().optional(),
  pays: z.string().optional(),
  telephone: z.string().optional(),
});

router.patch(
  "/",
  requireRole("admin", "superadmin"),
  asyncHandler(async (req, res) => {
    const d = validate(updateSchema, req.body);
    const { rows } = await req.db.query(
      `UPDATE tenants SET
         nom = COALESCE($1, nom), logo_url = COALESCE($2, logo_url),
         adresse = COALESCE($3, adresse), ville = COALESCE($4, ville),
         pays = COALESCE($5, pays), telephone = COALESCE($6, telephone)
       WHERE id = $7 RETURNING *`,
      [d.nom, d.logoUrl, d.adresse, d.ville, d.pays, d.telephone, req.auth.tenantId]
    );
    res.json(rows[0]);
  })
);

router.get(
  "/notifications",
  asyncHandler(async (req, res) => {
    const { rows } = await req.db.query(
      "SELECT * FROM notifications WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 50",
      [req.auth.tenantId]
    );
    res.json(rows);
  })
);

module.exports = router;
