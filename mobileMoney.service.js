const express = require("express");
const { z } = require("zod");
const { authenticate, dbContext, requireRole } = require("../middleware");
const { asyncHandler, ApiError, validate } = require("../lib/utils");
const mobileMoney = require("../services/mobileMoney.service");

const router = express.Router();

// Le catalogue des plans est public : la page d'accueil doit pouvoir
// l'afficher avant qu'un commerce ne soit connecté.
router.get(
  "/plans",
  dbContext(),
  asyncHandler(async (req, res) => {
    const { rows } = await req.db.query("SELECT * FROM plans ORDER BY prix_fcfa ASC");
    res.json(rows);
  })
);

router.use(authenticate(), dbContext());

router.get(
  "/",
  asyncHandler(async (req, res) => {
    const { rows } = await req.db.query(
      `SELECT s.*, pl.label, pl.prix_fcfa, pl.max_produits, pl.max_utilisateurs,
              pl.rapports_avances, pl.export_active, pl.clients_module, pl.sauvegarde_auto, pl.support
       FROM subscriptions s JOIN plans pl ON pl.key = s.plan
       WHERE s.tenant_id = $1`,
      [req.auth.tenantId]
    );
    if (!rows.length) throw new ApiError(404, "Abonnement introuvable.");
    res.json(rows[0]);
  })
);

const paySchema = z.object({
  plan: z.enum(["standard", "premium"]),
  operateur: z.enum(["mtn", "moov", "orange"]),
  telephone: z.string().min(6, "Numéro de téléphone Mobile Money requis."),
});

router.post(
  "/pay",
  requireRole("admin", "superadmin"),
  asyncHandler(async (req, res) => {
    const d = validate(paySchema, req.body);
    const planRes = await req.db.query("SELECT * FROM plans WHERE key = $1", [d.plan]);
    const plan = planRes.rows[0];
    if (!plan) throw new ApiError(404, "Plan inconnu.");

    const paymentRes = await req.db.query(
      `INSERT INTO payments (tenant_id, plan, montant, operateur, statut) VALUES ($1,$2,$3,$4,'en_attente') RETURNING *`,
      [req.auth.tenantId, d.plan, plan.prix_fcfa, d.operateur]
    );
    const payment = paymentRes.rows[0];

    const result = await mobileMoney.initiatePayment({
      operateur: d.operateur,
      montant: plan.prix_fcfa,
      telephone: d.telephone,
      reference: payment.id,
    });

    await req.db.query(`UPDATE payments SET statut = $1, reference_externe = $2 WHERE id = $3`, [
      result.statut,
      result.reference_externe,
      payment.id,
    ]);

    if (result.statut === "confirme") {
      await req.db.query(
        `UPDATE subscriptions SET plan = $1, status = 'actif', expiry = now() + interval '30 days', last_payment_at = now(), updated_at = now()
         WHERE tenant_id = $2`,
        [d.plan, req.auth.tenantId]
      );
    }

    res.status(result.statut === "confirme" ? 200 : 202).json({
      statut: result.statut,
      message:
        result.statut === "confirme"
          ? `Paiement reçu — abonnement ${plan.label} activé pour 30 jours.`
          : "Paiement en attente de confirmation par l'opérateur Mobile Money. Vérifiez votre téléphone.",
      simule: !!result.simule,
    });
  })
);

module.exports = router;
