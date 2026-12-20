-- Tombola WE LOVE EYA : schéma initial

CREATE SEQUENCE ticket_seq START 1;

CREATE TABLE participants (
  id               BIGSERIAL PRIMARY KEY,
  intent_id        UUID NOT NULL UNIQUE,
  name             TEXT NOT NULL CHECK (char_length(name) BETWEEN 2 AND 60),
  phone            TEXT NOT NULL UNIQUE CHECK (phone ~ '^01[0-9]{8}$'),
  status           TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','late')),
  ticket_seq       INTEGER UNIQUE,
  ticket_no        TEXT UNIQUE,
  code             TEXT UNIQUE,
  ref_code         TEXT UNIQUE,
  referred_by      BIGINT REFERENCES participants(id),
  referral_void    BOOLEAN NOT NULL DEFAULT FALSE,
  kkiapay_tx       TEXT UNIQUE,
  paid_amount      INTEGER,
  access_hash      TEXT,
  created_ip       TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_at          TIMESTAMPTZ,
  CONSTRAINT paid_has_ticket CHECK (status <> 'paid' OR (ticket_no IS NOT NULL AND code IS NOT NULL AND kkiapay_tx IS NOT NULL)),
  CONSTRAINT no_self_ref CHECK (referred_by IS NULL OR referred_by <> id)
);
CREATE INDEX participants_referred_by_idx ON participants(referred_by) WHERE status = 'paid';
CREATE INDEX participants_status_idx ON participants(status, paid_at DESC);

-- Paiements reçus que le serveur n'a pas pu rattacher (à régulariser par l'admin)
CREATE TABLE orphan_payments (
  kkiapay_tx   TEXT PRIMARY KEY,
  amount       INTEGER,
  raw          JSONB,
  received_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved     BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE admins (
  email          TEXT PRIMARY KEY,
  role           TEXT NOT NULL CHECK (role IN ('read','draw')),
  pass_hash      TEXT,
  totp_secret    TEXT,
  active         BOOLEAN NOT NULL DEFAULT FALSE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE admin_sessions (
  token_hash   TEXT PRIMARY KEY,
  email        TEXT NOT NULL REFERENCES admins(email) ON DELETE CASCADE,
  expires_at   TIMESTAMPTZ NOT NULL,
  created_ip   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE rate_limits (
  bucket        TEXT PRIMARY KEY,
  window_start  TIMESTAMPTZ NOT NULL,
  hits          INTEGER NOT NULL
);

CREATE TABLE audit_log (
  id          BIGSERIAL PRIMARY KEY,
  at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor       TEXT NOT NULL,
  action      TEXT NOT NULL,
  detail      JSONB,
  ip          TEXT
);

-- Une seule ligne : état du gel et du tirage
CREATE TABLE draw_state (
  id            SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  frozen_at     TIMESTAMPTZ,
  list_hash     TEXT,
  snapshot      JSONB,
  drawn_at      TIMESTAMPTZ,
  drawn_by      TEXT,
  result        JSONB
);
INSERT INTO draw_state (id) VALUES (1);

-- Empêche toute modification d'un participant payé après le gel (filet de sécurité côté base)
CREATE FUNCTION block_after_freeze() RETURNS trigger AS $$
BEGIN
  IF (SELECT frozen_at FROM draw_state WHERE id = 1) IS NOT NULL
     AND NEW.status = 'paid' AND (TG_OP = 'INSERT' OR OLD.status <> 'paid') THEN
    RAISE EXCEPTION 'list_frozen';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER participants_freeze_guard BEFORE INSERT OR UPDATE ON participants
  FOR EACH ROW EXECUTE FUNCTION block_after_freeze();

-- Le résultat du tirage ne peut être écrit qu'une fois
CREATE FUNCTION draw_once() RETURNS trigger AS $$
BEGIN
  IF OLD.drawn_at IS NOT NULL THEN RAISE EXCEPTION 'already_drawn'; END IF;
  IF OLD.frozen_at IS NOT NULL AND NEW.frozen_at IS DISTINCT FROM OLD.frozen_at THEN RAISE EXCEPTION 'already_frozen'; END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER draw_state_once BEFORE UPDATE ON draw_state FOR EACH ROW EXECUTE FUNCTION draw_once();
