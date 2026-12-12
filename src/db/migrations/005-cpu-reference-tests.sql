CREATE TABLE cpu_reference_sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  published_at TEXT,
  checked_at TEXT NOT NULL,
  rights TEXT NOT NULL,
  reference_gpu TEXT NOT NULL,
  scope TEXT NOT NULL
);
CREATE TABLE cpu_gaming_scores (
  cpu_id INTEGER NOT NULL REFERENCES processors(id),
  source_id TEXT NOT NULL REFERENCES cpu_reference_sources(id),
  score REAL NOT NULL CHECK (score > 0),
  PRIMARY KEY (cpu_id, source_id)
);
CREATE TABLE cpu_game_tests (
  game_id INTEGER NOT NULL REFERENCES games(id),
  cpu_id INTEGER NOT NULL REFERENCES processors(id),
  source_id TEXT NOT NULL REFERENCES cpu_reference_sources(id),
  average_fps REAL NOT NULL CHECK (average_fps > 0 AND average_fps <= 10000),
  settings TEXT NOT NULL,
  scope TEXT NOT NULL,
  PRIMARY KEY (game_id, cpu_id, source_id)
);
