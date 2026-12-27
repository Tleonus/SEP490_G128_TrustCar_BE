import { describe, expect, jest, test } from '@jest/globals';
import { runSetup } from '../scripts/setup-sell-requests.js';
import { SELL_REQUEST_COLLECTION, SELL_REQUEST_INDEXES } from '../src/migrations/sellRequestIndexes.js';

function fakeDb({ exists = false, indexes = [] } = {}) {
  const state = { exists, indexes: [{ name: '_id_', key: { _id: 1 } }, ...indexes] };
  const touched = new Set();
  const db = {
    databaseName: 'fixture_db',
    listCollections: () => ({ toArray: async () => (state.exists ? [{ name: SELL_REQUEST_COLLECTION }] : []) }),
    createCollection: jest.fn(async name => { touched.add(name); state.exists = true; }),
    collection: name => {
      touched.add(name);
      return { indexes: async () => state.indexes, createIndex: async (key, options) => { state.indexes.push({ key, ...options }); } };
    },
  };
  return { db, state, touched };
}

async function run(db, ...argv) {
  const lines = [];
  const { exitCode } = await runSetup({ argv, db, log: line => lines.push(line) });
  return { exitCode, output: lines.join('\n') };
}

describe('setup:sell-requests', () => {
  test('reports by default and writes nothing', async () => {
    const { db, state } = fakeDb();
    const { exitCode, output } = await run(db);
    expect(exitCode).toBe(0);
    expect(output).toMatch(/Target database: fixture_db[\s\S]*will be created[\s\S]*uniq_open_assessment \(unique\)[\s\S]*nothing was written/);
    expect(state).toMatchObject({ exists: false, indexes: [{ name: '_id_' }] });
  });

  test('creates one collection and five indexes, and does nothing the second time', async () => {
    const { db, state, touched } = fakeDb();
    expect((await run(db, '--apply', '--confirm-db=fixture_db')).exitCode).toBe(0);
    expect(state.indexes).toHaveLength(1 + SELL_REQUEST_INDEXES.length);
    const again = await run(db, '--apply', '--confirm-db=fixture_db');
    expect(again).toMatchObject({ exitCode: 0, output: expect.stringContaining('Indexes to create: none') });
    expect(state.indexes).toHaveLength(6);
    expect(db.createCollection).toHaveBeenCalledTimes(1);
    expect([...touched]).toEqual([SELL_REQUEST_COLLECTION]);
  });

  test.each([[['--apply']], [['--apply', '--confirm-db=other']], [['--force']], [['--apply', '--dry-run']]])(
    '%j is refused before any write', async argv => {
      const { db, state } = fakeDb();
      expect((await run(db, ...argv)).exitCode).toBe(2);
      expect(state.exists).toBe(false);
    },
  );

  test('stops when a different index already has the name', async () => {
    const { db, state } = fakeDb({ exists: true, indexes: [{ name: 'uniq_code', key: { code: 1 } }] });
    const { exitCode, output } = await run(db, '--apply', '--confirm-db=fixture_db');
    expect(exitCode).toBe(1);
    expect(output).toContain('uniq_code');
    expect(state.indexes).toHaveLength(2);
  });
});
