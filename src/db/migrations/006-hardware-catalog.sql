ALTER TABLE processors ADD COLUMN form_factor TEXT CHECK (form_factor IN ('Desktop','Mobile'));
ALTER TABLE processors ADD COLUMN inno_gaming_score REAL CHECK (inno_gaming_score > 0 AND inno_gaming_score <= 100);
ALTER TABLE graphics_cards ADD COLUMN g3d_mark REAL CHECK (g3d_mark > 0);
