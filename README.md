-- ============================================================================
-- StockPro Afrique — Séparation des rôles PostgreSQL
--
-- Pourquoi ? Le Row-Level Security (RLS) défini dans schema.sql ne protège
-- VRAIMENT vos données que si le rôle utilisé par l'API n'est pas le
-- propriétaire des tables (par défaut, PostgreSQL laisse le propriétaire
-- contourner le RLS). Ce script crée donc un rôle "app_user" à privilèges
-- limités, c'est lui que l'API doit utiliser au quotidien (DATABASE_URL).
--
-- À exécuter UNE FOIS avec un rôle administrateur (ex: postgres), juste
-- après schema.sql.
-- ============================================================================

DO $$ BEGIN
  CREATE ROLE app_user LOGIN PASSWORD 'CHANGE_ME';
EXCEPTION WHEN duplicate_object THEN
  RAISE NOTICE 'Le rôle app_user existe déjà, on continue.';
END $$;

GRANT CONNECT ON DATABASE stockpro TO app_user;
GRANT USAGE ON SCHEMA public TO app_user;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO app_user;
GRANT EXECUTE ON FUNCTION fn_signup_tenant(text, text, text, text, text, text, text) TO app_user;

-- Important : on NE FAIT PAS "ALTER TABLE ... OWNER TO app_user".
-- app_user reste un simple invité avec des GRANTs — c'est ce qui permet au
-- RLS de s'appliquer pleinement à ses requêtes, tandis que le rôle
-- propriétaire (utilisé par db:migrate) continue de tout voir pour les
-- opérations d'administration et de maintenance.

-- Pense-bête : mettez à jour le mot de passe ci-dessus puis reportez la
-- chaîne de connexion correspondante dans DATABASE_URL (.env).
