CREATE TABLE IF NOT EXISTS characters (
  id          SERIAL PRIMARY KEY,
  name        TEXT NOT NULL,
  class       TEXT NOT NULL,
  share_code  TEXT UNIQUE NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS moments (
  id            SERIAL PRIMARY KEY,
  character_id  INT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  text          TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS items (
  id            SERIAL PRIMARY KEY,
  character_id  INT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  item_key      TEXT NOT NULL,
  equipped      BOOLEAN NOT NULL DEFAULT false,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS gifts (
  id          SERIAL PRIMARY KEY,
  from_id     INT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  to_id       INT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  item_key    TEXT NOT NULL,
  note        TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
