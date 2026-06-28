const express = require("express");
const { dbContext } = require("../middleware");
const { asyncHandler, ApiError } = require("../lib/utils");
const mobileMoney = require("../services/mobileMoney.service");

const router = express.Router();

/**
 * Endpoint public appelé par l'opérateur Mobile Money pour confirmer (ou
 * signaler l'échec d') un paiement initié via /api/subscription/pay.
 * Pas d'authentification utilisateur ici — la confiance vient de la
 * vérification de signature (voir mobileMoney.service.js) à brancher lors
 * de l'intégration réelle avec chaque opérateur.
 */
router.post(
  "/webhook/:operateur",
  dbContext(), // pas de req.auth -> transaction en mode "superadmin" (cf. middleware/index.js)
  asyncHandler(async (req, res) => {
    const { operateur } = req.params;
    const valid = mobileMoney.verifyWebhookSignature(operateur, req.headers, req.body);
    if (!valid) throw new ApiError(401, "Signature de webhook invalide.");

    // Format attendu (à adapter selon la charge utile réelle de l'opérateur) :
    // { reference_externe: string, statut: 'confirme' | 'echoue' }
    const { reference_externe, statut } = req.body;
    if (!reference_externe || !["confirme", "echoue"].includes(statut)) {
      throw new ApiError(400, "Payload de webhook invalide.");
    }

    const { rows } = await req.db.query(
      `UPDATE payments SET statut = $1 WHERE reference_externe = $2 RETURNING *`,
      [statut, reference_externe]
    );
    const payment = rows[0];
    if (!payment) throw new ApiError(404, "Paiement correspondant introuvable.");

    if (statut === "confirme") {
      await req.db.query(
        `UPDATE subscriptions SET plan = $1, status = 'actif', expiry = now() + interval '30 days', last_payment_at = now(), updated_at = now()
         WHERE tenant_id = $2`,
        [payment.plan, payment.tenant_id]
      );
    }

    res.json({ received: true });
  })
);

module.exports = router;
