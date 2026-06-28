/**
 * Service Mobile Money — adaptateur unifié pour MTN MoMo, Moov Money, Orange Money.
 *
 * MODE SIMULATION (par défaut) : si les variables d'environnement de
 * l'opérateur ne sont pas configurées, ce service simule un paiement réussi
 * après un court délai — pratique pour développer et démontrer le produit
 * sans compte marchand réel.
 *
 * INTÉGRATION RÉELLE : chaque opérateur expose sa propre API REST avec ses
 * propres règles d'authentification (collection API, OAuth2, etc.) et ses
 * propres webhooks de confirmation. Les identifiants s'obtiennent sur le
 * portail développeur de chaque opérateur :
 *   - MTN MoMo  : https://momodeveloper.mtn.com
 *   - Orange Money : https://developer.orange.com
 *   - Moov Money : portail partenaire Moov Africa de votre pays
 *
 * Comme ces APIs évoluent et diffèrent par pays, le code ci-dessous ne fait
 * PAS d'hypothèse sur leur format exact : à l'endroit indiqué par
 * "TODO INTÉGRATION RÉELLE", remplacez l'appel simulé par un fetch() vers
 * l'endpoint officiel, en suivant la documentation à jour de l'opérateur
 * (demandez-moi de la rechercher avec vous quand vous serez prêt à brancher
 * un vrai compte marchand).
 */

const isConfigured = (operateur) => {
  if (operateur === "mtn") return !!process.env.MTN_MOMO_BASE_URL;
  if (operateur === "moov") return !!process.env.MOOV_MONEY_BASE_URL;
  if (operateur === "orange") return !!process.env.ORANGE_MONEY_BASE_URL;
  return false;
};

/**
 * Initie une demande de paiement (push USSD côté client Mobile Money).
 * @returns {Promise<{statut: 'en_attente'|'confirme'|'echoue', reference_externe: string}>}
 */
async function initiatePayment({ operateur, montant, telephone, reference }) {
  if (!isConfigured(operateur)) {
    // --- MODE SIMULATION ---
    return {
      statut: "confirme",
      reference_externe: `SIMULATION-${operateur.toUpperCase()}-${reference}`,
      simule: true,
    };
  }

  // --- TODO INTÉGRATION RÉELLE ---
  // Exemple de structure attendue (à adapter selon la doc officielle de l'opérateur) :
  //
  // const res = await fetch(`${process.env.MTN_MOMO_BASE_URL}/collection/v1_0/requesttopay`, {
  //   method: "POST",
  //   headers: { Authorization: `Bearer ${accessToken}`, "X-Reference-Id": reference, ... },
  //   body: JSON.stringify({ amount: montant, currency: "XOF", payer: { partyId: telephone } }),
  // });
  // ...
  //
  // Pour l'instant on retombe sur la simulation pour ne pas bloquer le développement.
  return { statut: "en_attente", reference_externe: `PENDING-${operateur.toUpperCase()}-${reference}`, simule: true };
}

/**
 * À appeler depuis le endpoint webhook de chaque opérateur pour confirmer
 * un paiement de façon asynchrone (les opérateurs notifient le serveur une
 * fois le client ayant validé via son code USSD/PIN).
 */
function verifyWebhookSignature(/* operateur, headers, rawBody */) {
  // TODO INTÉGRATION RÉELLE : vérifier la signature HMAC fournie par l'opérateur
  // avant de faire confiance au contenu du webhook.
  return true;
}

module.exports = { initiatePayment, verifyWebhookSignature, isConfigured };
