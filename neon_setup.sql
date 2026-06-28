const { pool } = require("../config/db");
const { verifyToken, ApiError } = require("../lib/utils");

/**
 * 1) AUTHENTIFICATION
 * Lit le header "Authorization: Bearer <token>", vérifie le JWT et attache
 * req.auth = { userId, tenantId, role }. Si `optional` est vrai, ne bloque
 * pas la requête en l'absence de token (utile pour /auth/login).
 */
function authenticate({ optional = false } = {}) {
  return (req, res, next) => {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : null;
    if (!token) {
      if (optional) return next();
      return next(new ApiError(401, "Authentification requise."));
    }
    try {
      const payload = verifyToken(token);
      req.auth = payload; // { userId, tenantId, role }
      next();
    } catch (err) {
      next(new ApiError(401, "Session invalide ou expirée, veuillez vous reconnecter."));
    }
  };
}

/**
 * 2) CONTEXTE BASE DE DONNÉES MULTI-TENANT
 * Ouvre une transaction dédiée pour la requête HTTP, configure les variables
 * de session lues par les politiques RLS (voir schema.sql), attache un
 * client req.db, puis committe/annule et libère la connexion à la fin.
 *
 * Défense en profondeur : en plus du RLS, CHAQUE requête SQL écrite dans les
 * contrôleurs filtre explicitement par tenant_id — l'isolation ne dépend
 * donc pas uniquement de cette couche.
 */
function dbContext() {
  return async (req, res, next) => {
    const client = await pool.connect();
    req.db = client;

    const finalize = async (commit) => {
      if (finalize.done) return;
      finalize.done = true;
      try {
        await client.query(commit ? "COMMIT" : "ROLLBACK");
      } catch (e) {
        // eslint-disable-next-line no-console
        console.error("Erreur lors du commit/rollback :", e.message);
      } finally {
        client.release();
      }
    };

    try {
      await client.query("BEGIN");
      const tenantId = req.auth?.tenantId || null;
      // Une requête sans req.auth est par nature une route publique
      // (login/signup) qui doit pouvoir chercher un utilisateur par e-mail
      // avant qu'un contexte "tenant" n'existe. On l'autorise donc à lire/
      // écrire sans restriction tenant pour cette seule transaction ; les
      // contrôleurs de ces routes publiques restent volontairement très
      // ciblés (ex: SELECT ... WHERE lower(email) = $1).
      const isSuperadmin = req.auth?.role === "superadmin" || !req.auth;
      const userId = req.auth?.userId || null;
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId || ""]);
      await client.query("SELECT set_config('app.is_superadmin', $1, true)", [isSuperadmin ? "true" : "false"]);
      await client.query("SELECT set_config('app.user_id', $1, true)", [userId || ""]);
    } catch (err) {
      await finalize(false);
      return next(err);
    }

    res.once("finish", () => finalize(res.statusCode < 400));
    res.once("close", () => finalize(false));
    next();
  };
}

/** 3) RÔLES — bloque si req.auth.role n'est pas dans la liste autorisée. */
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.auth || !roles.includes(req.auth.role)) {
      return next(new ApiError(403, "Vous n'avez pas les droits nécessaires pour cette action."));
    }
    next();
  };
}

/**
 * 4) PERMISSIONS GRANULAIRES (admin/superadmin = accès complet toujours ;
 * vendeur = selon role_permissions personnalisé par commerce)
 */
function requirePermission(action) {
  return async (req, res, next) => {
    try {
      if (req.auth.role === "superadmin" || req.auth.role === "admin") return next();
      const { rows } = await req.db.query(
        `SELECT can_ventes, can_stock, can_rapports FROM role_permissions WHERE tenant_id = $1 AND role = 'vendeur'`,
        [req.auth.tenantId]
      );
      const perms = rows[0] || { can_ventes: true, can_stock: false, can_rapports: false };
      const map = { ventes: perms.can_ventes, stock: perms.can_stock, rapports: perms.can_rapports };
      if (!map[action]) return next(new ApiError(403, "Action non autorisée pour votre rôle."));
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Variante de requirePermission qui autorise l'accès si AU MOINS UNE des
 * permissions listées est accordée. Utile pour les lectures partagées entre
 * deux usages métier différents — ex: le catalogue produit (GET /products)
 * doit rester lisible par un vendeur autorisé à VENDRE même s'il n'a pas la
 * permission de gérer le STOCK (ce sont deux droits différents : voir les
 * produits pour les encaisser, vs. les créer/modifier/supprimer).
 */
function requireAnyPermission(...actions) {
  return async (req, res, next) => {
    try {
      if (req.auth.role === "superadmin" || req.auth.role === "admin") return next();
      const { rows } = await req.db.query(
        `SELECT can_ventes, can_stock, can_rapports FROM role_permissions WHERE tenant_id = $1 AND role = 'vendeur'`,
        [req.auth.tenantId]
      );
      const perms = rows[0] || { can_ventes: true, can_stock: false, can_rapports: false };
      const map = { ventes: perms.can_ventes, stock: perms.can_stock, rapports: perms.can_rapports };
      if (!actions.some((a) => map[a])) return next(new ApiError(403, "Action non autorisée pour votre rôle."));
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * 5) ABONNEMENT ACTIF — bloque l'accès aux modules métier si l'abonnement
 * du commerce est expiré ou suspendu (sauf les routes d'abonnement elles-mêmes).
 */
function requireActiveSubscription() {
  return async (req, res, next) => {
    try {
      if (req.auth.role === "superadmin") return next();
      const { rows } = await req.db.query(
        `SELECT status, expiry FROM subscriptions WHERE tenant_id = $1`,
        [req.auth.tenantId]
      );
      const sub = rows[0];
      if (!sub) return next(new ApiError(404, "Abonnement introuvable pour ce commerce."));

      // Auto-expiration : si la date d'expiration est dépassée, on la marque "expire".
      if (sub.status === "actif" && sub.expiry && new Date(sub.expiry) < new Date()) {
        await req.db.query(`UPDATE subscriptions SET status = 'expire', updated_at = now() WHERE tenant_id = $1`, [req.auth.tenantId]);
        sub.status = "expire";
      }

      if (sub.status === "suspendu") {
        return next(new ApiError(403, "Ce compte a été suspendu par l'administrateur de la plateforme."));
      }
      if (sub.status === "expire") {
        return next(new ApiError(402, "Abonnement expiré. Veuillez le renouveler pour continuer."));
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

/** 6) GESTIONNAIRE D'ERREURS CENTRAL */
function errorHandler(err, req, res, next) { // eslint-disable-line no-unused-vars
  const status = err.statusCode || 500;
  if (status >= 500) {
    // eslint-disable-next-line no-console
    console.error(err);
  }
  res.status(status).json({
    error: true,
    message: status >= 500 ? "Une erreur interne est survenue." : err.message,
    details: err.details || undefined,
  });
}

module.exports = {
  authenticate,
  dbContext,
  requireRole,
  requirePermission,
  requireAnyPermission,
  requireActiveSubscription,
  errorHandler,
};
