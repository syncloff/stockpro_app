const express = require("express");
const { z } = require("zod");
const { authenticate, dbContext } = require("../middleware");
const { asyncHandler, ApiError, validate, hashPassword, comparePassword, signToken } = require("../lib/utils");

const router = express.Router();

const signupSchema = z.object({
  nomCommerce: z.string().min(2, "Le nom du commerce est requis."),
  ville: z.string().optional().default(""),
  pays: z.string().optional().default(""),
  telephone: z.string().optional().default(""),
  adminNom: z.string().min(2, "Votre nom est requis."),
  email: z.string().email("Adresse e-mail invalide."),
  password: z.string().min(8, "Le mot de passe doit contenir au moins 8 caractères."),
});

router.post(
  "/signup",
  dbContext(),
  asyncHandler(async (req, res) => {
    const data = validate(signupSchema, req.body);

    const existing = await req.db.query("SELECT id FROM users WHERE lower(email) = lower($1)", [data.email]);
    if (existing.rows.length) throw new ApiError(409, "Un compte existe déjà avec cette adresse e-mail.");

    const passwordHash = await hashPassword(data.password);
    const { rows } = await req.db.query(
      "SELECT * FROM fn_signup_tenant($1,$2,$3,$4,$5,$6,$7)",
      [data.nomCommerce, data.ville, data.pays, data.telephone, data.adminNom, data.email, passwordHash]
    );
    const { tenant_id: tenantId, user_id: userId } = rows[0];

    const token = signToken({ userId, tenantId, role: "admin" });
    res.status(201).json({
      token,
      user: { id: userId, nom: data.adminNom, email: data.email, role: "admin" },
      tenant: { id: tenantId, nom: data.nomCommerce, ville: data.ville, pays: data.pays },
    });
  })
);

const loginSchema = z.object({
  email: z.string().email("Adresse e-mail invalide."),
  password: z.string().min(1, "Mot de passe requis."),
});

router.post(
  "/login",
  dbContext(),
  asyncHandler(async (req, res) => {
    const data = validate(loginSchema, req.body);

    const { rows } = await req.db.query(
      `SELECT u.id, u.tenant_id, u.nom, u.email, u.password_hash, u.role,
              s.status AS subscription_status
       FROM users u
       LEFT JOIN subscriptions s ON s.tenant_id = u.tenant_id
       WHERE lower(u.email) = lower($1)`,
      [data.email]
    );
    const user = rows[0];
    if (!user) throw new ApiError(401, "Adresse e-mail ou mot de passe incorrect.");

    const ok = await comparePassword(data.password, user.password_hash);
    if (!ok) throw new ApiError(401, "Adresse e-mail ou mot de passe incorrect.");

    if (user.subscription_status === "suspendu") {
      throw new ApiError(403, "Ce compte a été suspendu par l'administrateur de la plateforme.");
    }

    const token = signToken({ userId: user.id, tenantId: user.tenant_id, role: user.role });
    res.json({
      token,
      user: { id: user.id, nom: user.nom, email: user.email, role: user.role, tenantId: user.tenant_id },
    });
  })
);

router.get(
  "/me",
  authenticate(),
  dbContext(),
  asyncHandler(async (req, res) => {
    const { rows } = await req.db.query(
      `SELECT u.id, u.nom, u.email, u.role, u.tenant_id,
              t.nom AS tenant_nom, t.ville, t.pays, t.devise,
              sub.plan, sub.status AS subscription_status, sub.expiry,
              rp.can_ventes, rp.can_stock, rp.can_rapports
       FROM users u
       LEFT JOIN tenants t ON t.id = u.tenant_id
       LEFT JOIN subscriptions sub ON sub.tenant_id = u.tenant_id
       LEFT JOIN role_permissions rp ON rp.tenant_id = u.tenant_id AND rp.role = 'vendeur'
       WHERE u.id = $1`,
      [req.auth.userId]
    );
    if (!rows.length) throw new ApiError(404, "Utilisateur introuvable.");
    res.json(rows[0]);
  })
);

module.exports = router;
