import { librarySelection } from '../data/library-selection.js';
import snapshot from '../data/library-metadata.json' with { type: 'json' };

export function seedLibrary(db) {
  const metadata = new Map(snapshot.items.map(item => [item.steamId, item]));
  const upsert = db.prepare(`INSERT INTO games(name,slug,identity_key,steam_appid,genre,description,image_url,page_url,edition_note,library_rank,catalog_metadata_json)
    VALUES (@name,@slug,@key,@steam,@genre,@description,@image,@source,@edition,@rank,@metadata)
    ON CONFLICT(identity_key) DO UPDATE SET genre=excluded.genre,description=excluded.description,
      image_url=excluded.image_url,edition_note=coalesce(excluded.edition_note,games.edition_note),
      library_rank=excluded.library_rank,catalog_metadata_json=excluded.catalog_metadata_json`);
  // Запускается в общей транзакции seedDatabase. Существующие ID, slug и FPS сохраняются.
  librarySelection.forEach((game, index) => {
    const details = metadata.get(game.steamId);
    if (!details) throw Error(`Нет проверенных сведений для ${game.title}`);
    upsert.run({ name:game.title, slug:game.slug, key:`steam:${game.steamId}`, steam:game.steamId,
      genre:game.genre, description:game.description, image:details.imageUrl, source:details.sourceUrl,
      edition:game.edition ?? null, rank:index+1, metadata:JSON.stringify(details) });
  });
}
