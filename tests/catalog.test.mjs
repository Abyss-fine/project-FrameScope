import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { games } from '../public/assets/js/data/games.js';

test('начальные записи игр имеют уникальные идентификаторы и локальные иллюстрации', () => {
  assert.ok(games.length > 0);
  assert.equal(new Set(games.map((game) => game.id)).size, games.length);
  for (const game of games) {
    assert.match(game.id, /^[a-z0-9-]+$/);
    assert.ok(existsSync(new URL('../public/' + game.image, import.meta.url)));
    assert.match(game.source, /^https:\/\//);
    assert.ok(game.description.length > 30);
  }
});

test('локальные ссылки HTML, стили, скрипты и Bootstrap существуют', () => {
  for (const name of ['index.html', 'catalog.html', 'game.html']) {
    const html = readFileSync(new URL('../public/' + name, import.meta.url), 'utf8');
    for (const [, path] of html.matchAll(/(?:src|href)="([^"#?]+)(?:[?#][^"]*)?"/g)) {
      if (/^(https?:|mailto:)/.test(path)) continue;
      assert.ok(existsSync(new URL('../public/' + path, import.meta.url)), name + ': ' + path);
    }
  }
});
