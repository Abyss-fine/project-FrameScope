ALTER TABLE games ADD COLUMN library_rank INTEGER CHECK (library_rank IS NULL OR library_rank > 0);
ALTER TABLE games ADD COLUMN catalog_metadata_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(catalog_metadata_json));
CREATE INDEX idx_games_library ON games(library_rank, featured, id);
