export const LOCAL_DB_SCHEMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS produtos_local (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  sync_rev INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT NULL,
  nome TEXT NOT NULL DEFAULT '',
  condicao TEXT NOT NULL,
  categoria TEXT NOT NULL,
  preco_usuario REAL NOT NULL,
  observacoes_usuario TEXT NOT NULL DEFAULT '',
  fotos TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'pendente',
  descricao_curta TEXT NULL,
  descricao_longa TEXT NULL,
  preco_medio_mercado REAL NULL,
  preco_minimo_mercado REAL NULL,
  preco_maximo_mercado REAL NULL,
  preco_sugerido REAL NULL,
  justificativa_preco TEXT NULL,
  tags TEXT NOT NULL DEFAULT '[]',
  sync_status TEXT NOT NULL DEFAULT 'synced',
  sync_error TEXT NULL
);

CREATE INDEX IF NOT EXISTS idx_produtos_local_user_created
  ON produtos_local(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS fotos_locais (
  id TEXT PRIMARY KEY NOT NULL,
  produto_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  local_path TEXT NOT NULL,
  remote_path TEXT NOT NULL,
  remote_url TEXT NULL,
  ordem INTEGER NOT NULL DEFAULT 0,
  upload_status TEXT NOT NULL DEFAULT 'pending',
  last_error TEXT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fotos_locais_produto
  ON fotos_locais(user_id, produto_id, ordem ASC);

CREATE TABLE IF NOT EXISTS sync_outbox (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  produto_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_retry_at INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sync_outbox_due
  ON sync_outbox(user_id, next_retry_at ASC, created_at ASC);

CREATE TABLE IF NOT EXISTS sync_meta (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);
`;
