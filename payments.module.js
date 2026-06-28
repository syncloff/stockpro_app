const express = require("express");
const { z } = require("zod");
const { authenticate, dbContext, requireActiveSubscription, requirePermission } = require("../middleware");
const { asyncHandler, ApiError, validate } = require("../lib/utils");

const router = express.Router();
router.use(authenticate(), dbContext(), requireActiveSubscription(), requirePermission("ventes"));

router.get(
  "/",
  asyncHandler(async (req, res) => {
    const { from, to, limit = 100 } = req.query;
    const params = [req.auth.tenantId];
    let sql = `SELECT s.*, u.nom AS vendeur_nom FROM sales s LEFT JOIN users u ON u.id = s.user_id WHERE s.tenant_id = $1`;
    if (from) { params.push(from); sql += ` AND created_at >= $${params.length}`; }
    if (to) { params.push(to); sql += ` AND created_at <= $${params.length}`; }
    params.push(Number(limit));
    sql += ` ORDER BY created_at DESC LIMIT $${params.length}`;
    const { rows } = await req.db.query(sql, params);
    res.json(rows);
  })
);

router.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const sale = await req.db.query("SELECT * FROM sales WHERE id = $1 AND tenant_id = $2", [req.params.id, req.auth.tenantId]);
    if (!sale.rows.length) throw new ApiError(404, "Vente introuvable.");
    const items = await req.db.query("SELECT * FROM sale_items WHERE sale_id = $1", [req.params.id]);
    res.json({ ...sale.rows[0], items: items.rows });
  })
);

const saleSchema = z.object({
  clientId: z.string().uuid().nullable().optional(),
  remise: z.number().nonnegative().default(0),
  paiementMethode: z.enum(["especes", "mobile_money", "credit"]),
  operateurMm: z.enum(["mtn", "moov", "orange"]).nullable().optional(),
  items: z
    .array(
      z.object({
        produitId: z.string().uuid(),
        quantite: z.number().int().positive(),
      })
    )
    .min(1, "Le panier ne peut pas être vide."),
});

router.post(
  "/",
  asyncHandler(async (req, res) => {
    const d = validate(saleSchema, req.body);

    // Verrouille les lignes produits concernées pour éviter les ventes en
    // double simultanées qui descendraient le stock sous zéro (race condition).
    const ids = d.items.map((i) => i.produitId);
    const { rows: products } = await req.db.query(
      `SELECT * FROM products WHERE id = ANY($1) AND tenant_id = $2 FOR UPDATE`,
      [ids, req.auth.tenantId]
    );
    const byId = Object.fromEntries(products.map((p) => [p.id, p]));

    let total = 0;
    for (const item of d.items) {
      const p = byId[item.produitId];
      if (!p) throw new ApiError(404, `Produit introuvable (${item.produitId}).`);
      if (p.quantite < item.quantite) throw new ApiError(409, `Stock insuffisant pour "${p.nom}" (disponible : ${p.quantite}).`);
      total += Number(p.prix_vente) * item.quantite;
    }

    const saleRes = await req.db.query(
      `INSERT INTO sales (tenant_id, client_id, user_id, total, remise, paiement_methode, operateur_mm)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [req.auth.tenantId, d.clientId || null, req.auth.userId, total, d.remise, d.paiementMethode, d.operateurMm || null]
    );
    const sale = saleRes.rows[0];

    for (const item of d.items) {
      const p = byId[item.produitId];
      await req.db.query(
        `INSERT INTO sale_items (tenant_id, sale_id, product_id, nom_produit, prix_vente, prix_achat, quantite)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [req.auth.tenantId, sale.id, p.id, p.nom, p.prix_vente, p.prix_achat, item.quantite]
      );
      await req.db.query(`UPDATE products SET quantite = quantite - $1, updated_at = now() WHERE id = $2`, [item.quantite, p.id]);
      await req.db.query(
        `INSERT INTO stock_movements (tenant_id, product_id, type, quantite, note, created_by)
         VALUES ($1,$2,'vente',$3,$4,$5)`,
        [req.auth.tenantId, p.id, item.quantite, `Vente ${sale.id}`, req.auth.userId]
      );
    }

    if (d.paiementMethode === "credit" && d.clientId) {
      await req.db.query(`UPDATE clients SET credit_solde = credit_solde + $1 WHERE id = $2 AND tenant_id = $3`, [
        total - d.remise,
        d.clientId,
        req.auth.tenantId,
      ]);
    }

    res.status(201).json({ ...sale, items: d.items.map((i) => ({ ...i, nom: byId[i.produitId].nom, prixVente: byId[i.produitId].prix_vente })) });
  })
);

module.exports = router;
