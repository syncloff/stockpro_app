const express = require("express");
const { z } = require("zod");
const { authenticate, dbContext, requireActiveSubscription, requirePermission, requireAnyPermission } = require("../middleware");
const { asyncHandler, ApiError, validate } = require("../lib/utils");

const router = express.Router();
router.use(authenticate(), dbContext(), requireActiveSubscription());

router.get(
  "/",
  requireAnyPermission("stock", "ventes"),
  asyncHandler(async (req, res) => {
    const { search = "", categorie } = req.query;
    const params = [req.auth.tenantId, `%${search}%`];
    let sql = `SELECT * FROM products WHERE tenant_id = $1 AND (nom ILIKE $2 OR code_barre ILIKE $2)`;
    if (categorie && categorie !== "Toutes") { params.push(categorie); sql += ` AND categorie = $${params.length}`; }
    sql += " ORDER BY nom ASC";
    const { rows } = await req.db.query(sql, params);
    res.json(rows);
  })
);

router.get(
  "/movements",
  requirePermission("stock"),
  asyncHandler(async (req, res) => {
    const { rows } = await req.db.query(
      `SELECT m.*, p.nom AS produit_nom FROM stock_movements m
       LEFT JOIN products p ON p.id = m.product_id
       WHERE m.tenant_id = $1 ORDER BY m.created_at DESC LIMIT 200`,
      [req.auth.tenantId]
    );
    res.json(rows);
  })
);

const productSchema = z.object({
  nom: z.string().min(1, "Le nom du produit est requis."),
  categorie: z.string().optional().default(""),
  prixAchat: z.number().nonnegative(),
  prixVente: z.number().nonnegative(),
  quantite: z.number().int().nonnegative(),
  seuilAlerte: z.number().int().nonnegative(),
  codeBarre: z.string().optional().default(""),
});

router.post(
  "/",
  requirePermission("stock"),
  asyncHandler(async (req, res) => {
    const d = validate(productSchema, req.body);

    const planRes = await req.db.query(
      `SELECT pl.max_produits FROM subscriptions s JOIN plans pl ON pl.key = s.plan WHERE s.tenant_id = $1`,
      [req.auth.tenantId]
    );
    const maxProduits = planRes.rows[0]?.max_produits;
    if (maxProduits !== null && maxProduits !== undefined) {
      const countRes = await req.db.query("SELECT count(*) FROM products WHERE tenant_id = $1", [req.auth.tenantId]);
      if (Number(countRes.rows[0].count) >= maxProduits) {
        throw new ApiError(402, `Limite de ${maxProduits} produits atteinte pour votre plan. Passez à un plan supérieur pour continuer.`);
      }
    }

    const { rows } = await req.db.query(
      `INSERT INTO products (tenant_id, nom, categorie, prix_achat, prix_vente, quantite, seuil_alerte, code_barre)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [req.auth.tenantId, d.nom, d.categorie, d.prixAchat, d.prixVente, d.quantite, d.seuilAlerte, d.codeBarre || null]
    );
    await req.db.query(
      `INSERT INTO stock_movements (tenant_id, product_id, type, quantite, note, created_by)
       VALUES ($1,$2,'creation',$3,'Ajout produit',$4)`,
      [req.auth.tenantId, rows[0].id, d.quantite, req.auth.userId]
    );
    res.status(201).json(rows[0]);
  })
);

router.put(
  "/:id",
  requirePermission("stock"),
  asyncHandler(async (req, res) => {
    const d = validate(productSchema, req.body);
    const { rows } = await req.db.query(
      `UPDATE products SET nom=$1, categorie=$2, prix_achat=$3, prix_vente=$4, quantite=$5,
         seuil_alerte=$6, code_barre=$7, updated_at = now()
       WHERE id = $8 AND tenant_id = $9 RETURNING *`,
      [d.nom, d.categorie, d.prixAchat, d.prixVente, d.quantite, d.seuilAlerte, d.codeBarre || null, req.params.id, req.auth.tenantId]
    );
    if (!rows.length) throw new ApiError(404, "Produit introuvable.");
    res.json(rows[0]);
  })
);

router.delete(
  "/:id",
  requirePermission("stock"),
  asyncHandler(async (req, res) => {
    const { rowCount } = await req.db.query("DELETE FROM products WHERE id = $1 AND tenant_id = $2", [req.params.id, req.auth.tenantId]);
    if (!rowCount) throw new ApiError(404, "Produit introuvable.");
    res.status(204).send();
  })
);

module.exports = router;
