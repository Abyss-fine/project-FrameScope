import initSqlJs from 'sql.js';
import { normalizeName } from '../src/services/normalize.js';
import { graphicsSettings } from '../src/services/graphics-settings.js';
import { estimate } from '../src/services/estimate.js';

async function fetchSnapshot(name) {
  const response = await fetch(new URL(name, import.meta.url), { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${name}`);
  return new Response(response.body.pipeThrough(new DecompressionStream('gzip')));
}

export async function createForecast(snapshot) {
  const [SQL, bytes] = await Promise.all([
    initSqlJs({ locateFile: () => new URL(snapshot.wasm, import.meta.url).href }),
    fetchSnapshot(snapshot.database).then(response => response.arrayBuffer())
  ]);
  const connection = new SQL.Database(new Uint8Array(bytes));
  connection.create_function('normalize_name', normalizeName);

  // Поддерживаем интерфейс чтения better-sqlite3, который используют общие SQL-запросы.
  function readRows(sql, params, firstOnly) {
    const statement = connection.prepare(sql);
    try {
      statement.bind(params);
      if (firstOnly) return statement.step() ? statement.getAsObject() : undefined;
      const rows = [];
      while (statement.step()) rows.push(statement.getAsObject());
      return rows;
    } finally { statement.free(); }
  }
  const db = {
    prepare: sql => ({ get: (...params) => readRows(sql, params, true), all: (...params) => readRows(sql, params, false) })
  };
  const insert = `INSERT INTO benchmarks (${snapshot.columns.join(', ')}) VALUES (${snapshot.columns.map(() => '?').join(', ')})`;
  const groupRequests = new Map();
  let currentGameId;

  async function withGame(gameId, signal, run) {
    signal?.throwIfAborted();
    const group = Math.floor((gameId - 1) / snapshot.groupSize);
    const name = snapshot.groups[group];
    if (name && !groupRequests.has(group)) {
      const request = fetchSnapshot(name).then(response => response.json()).catch(error => {
        groupRequests.delete(group);
        throw error;
      });
      groupRequests.set(group, request);
    }
    const games = await groupRequests.get(group);
    signal?.throwIfAborted();

    // Подмена строк и SQL-расчёт выполняются подряд, без ожидания между ними.
    // Так два запроса из формы не используют данные соседних игр.
    if (gameId !== currentGameId) {
      connection.run('BEGIN');
      try {
        connection.run("DELETE FROM benchmarks WHERE data_type='estimated'");
        for (const row of games?.[gameId] ?? []) connection.run(insert, row);
        connection.run('COMMIT');
        currentGameId = gameId;
      } catch (error) {
        connection.run('ROLLBACK');
        throw error;
      }
    }
    return run();
  }
  return {
    settings: (gameId, gpuId, signal) => withGame(gameId, signal, () => graphicsSettings(db, gameId, gpuId)),
    estimate: (payload, signal) => withGame(payload.gameId, signal, () => estimate(db, payload))
  };
}
