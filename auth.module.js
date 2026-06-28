const express = require("express");
const { z } = require("zod");
const crypto = require("crypto");
const { authenticate, dbContext, requireActiveSubscription, requireRole } = require("../middleware");
const { asyncHandler, ApiError, validate, hashPassword } = require("../lib/utils");

const router = express.Router();
router.use(authenticate(), dbContext(), requireActiveSubscription(), requireRole("admin", "superadmin"));

router.get(
  "/",
  asyncHandler(async (req, res) => {
    const { rows } = await req.db.query(
      "SELECT id, nom, email, role, created_at FROM users WHERE tenant_id = $1 ORDER BY created_at ASC",
      [req.auth.tenantId]
    );
    res.json(rows);
  })
);

const userSchema = z.object({
  nom: z.string().min(1, "Le nom est requis."),
  email: z.string().email("Adresse e-mail invalide."),
  role: z.enum(["admin", "vendeur"]),
  password: z.string().min(8).optional(),
});

router.post(
  "/",
  asyncHandler(async (req, res) => {
    const d = validate(userSchema, req.body);

    const planRes = await req.db.query(
      `SELECT pl.max_utilisateurs FROM subscriptions s JOIN plans pl ON pl.key = s.plan WHERE s.tenant_id = $1`,
      [req.auth.tenantId]
    );
    const max = planRes.rows[0]?.max_utilisateurs;
    if (max !== null && max !== undefined) {
      const countRes = await req.db.query("SELECT count(*) FROM users WHERE tenant_id = $1", [req.auth.tenantId]);
      if (Number(countRes.rows[0].count) >= max) {
        throw new ApiError(402, `Votre plan permet ${max} utilisateur(s) maximum. Passez à un plan supérieur pour en ajouter.`);
      }
    }

    const existing = await req.db.query("SELECT id FROM users WHERE lower(email) = lower($1)", [d.email]);
    if (existing.rows.length) throw new ApiError(409, "Un utilisateur existe déjà avec cet e-mail.");

    // Mot de passe temporaire généré si non fourni — à communiquer à l'utilisateur
    // (en production : lui envoyer un lien de définition de mot de passe par e-mail/SMS).
    const tempPassword = d.password || crypto.randomBytes(6).toString("hex");
    const passwordHash = await hashPassword(tempPassword);

    const { rows } = await req.db.query(
      "INSERT INTO users (tenant_id, nom, email, password_hash, role) VALUES ($1,$2,$3,$4,$5) RETURNING id, nom, email, role",
      [req.auth.tenantId, d.nom, d.email, passwordHash, d.role]
    );
    res.status(201).json({ ...rows[0], temporaryPassword: d.password ? undefined : tempPassword });
  })
);

router.delete(
  "/:id",
  asyncHandler(async (req, res) => {
    const { rowCount } = await req.db.query(
      "DELETE FROM users WHERE id = $1 AND tenant_id = $2 AND role != 'admin'",
      [req.params.id, req.auth.tenantId]
    );
    if (!rowCount) throw new ApiError(404, "Utilisateur introuvable ou impossible à supprimer.");
    res.status(204).send();
  })
);

// --- Permissions personnalisées du rôle "vendeur" pour ce commerce ---
router.get(
  "/permissions/vendeur",
  asyncHandler(async (req, res) => {
    const { rows } = await req.db.query(
      "SELECT can_ventes, can_stock, can_rapports FROM role_permissions WHERE tenant_id = $1 AND role = 'vendeur'",
      [req.auth.tenantId]
    );
    res.json(rows[0] || { can_ventes: true, can_stock: false, can_rapports: false });
  })
);

const permsSchema = z.object({
  canVentes: z.boolean().optional(),
  canStock: z.boolean().optional(),
  canRapports: z.boolean().optional(),
});

router.patch(
  "/permissions/vendeur",
  asyncHandler(async (req, res) => {
    const d = validate(permsSchema, req.body);
    const { rows } = await req.db.query(
      `INSERT INTO role_permissions (tenant_id, role, can_ventes, can_stock, can_rapports)
       VALUES ($1, 'vendeur', COALESCE($2, true), COALESCE($3, false), COALESCE($4, false))
       ON CONFLICT (tenant_id, role) DO UPDATE SET
         can_ventes = COALESCE($2, role_permissions.can_ventes),
         can_stock = COALESCE($3, role_permissions.can_stock),
         can_rapports = COALESCE($4, role_permissions.can_rapports)
       RETURNING can_ventes, can_stock, can_rapports`,
      [req.auth.tenantId, d.canVentes, d.canStock, d.canRapports]
    );
    res.json(rows[0]);
  })
);

module.exports = router;
