import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import plugin, { rule } from '../src/index.mjs';

const root = resolve(import.meta.dirname, '..');
const pluginPath = join(root, 'src/index.mjs');
const oxlintBin =
  process.env.OXLINT_BIN ??
  (existsSync(join(root, 'node_modules/.bin/oxlint'))
    ? join(root, 'node_modules/.bin/oxlint')
    : 'oxlint');

const PLUGIN_NAME = 'oxlint-no-empty-fallback-in-sync';
const RULE_NAME = 'no-empty-fallback-in-sync';
const DIAGNOSTIC_CODE = `${PLUGIN_NAME}(${RULE_NAME})`;

function lint(code, filename = 'fixture.ts') {
  const dir = mkdtempSync(join(tmpdir(), `${PLUGIN_NAME}-`));
  try {
    const configPath = join(dir, '.oxlintrc.json');
    const filePath = join(dir, filename);
    writeFileSync(
      configPath,
      JSON.stringify({
        categories: { correctness: 'off' },
        jsPlugins: [pluginPath],
        rules: {
          [`${PLUGIN_NAME}/${RULE_NAME}`]: 'error',
        },
      }),
    );
    writeFileSync(filePath, code);
    const result = spawnSync(oxlintBin, ['-c', configPath, '-f', 'json', filePath], {
      cwd: dir,
      encoding: 'utf8',
    });
    assert.ifError(result.error);
    assert.ok(
      result.status === 0 || result.status === 1,
      `Unexpected exit code ${result.status}: ${result.stderr || result.stdout}`,
    );
    const parsed = JSON.parse(result.stdout);
    return parsed.diagnostics.filter((d) => d.code === DIAGNOSTIC_CODE);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('exports plugin metadata and standalone rule', () => {
  assert.equal(plugin.meta.name, PLUGIN_NAME);
  assert.equal(plugin.rules[RULE_NAME], rule);
  assert.equal(typeof rule.create, 'function');
});

test('flags empty-array fallbacks flowing into destructive sync and replace calls', () => {
  const failingCases = [
    [
      'direct .catch(() => []) passed to replaceSnapshot',
      'async function run() { const rows = await list().catch(() => []); return replaceSnapshot(rows); }',
    ],
    [
      'aliased empty fallback passed to reconcileItems',
      'async function f() { const rows = await load().catch(() => []); const snapshot = rows; await reconcileItems(snapshot); }',
    ],
    [
      'inline await .catch(() => { return []; }) passed to store.replaceAll',
      'async function f() { await store.replaceAll(await db.list().catch(() => { return []; })); }',
    ],
    [
      'helper returning [] in catch block passed to deleteMissing',
      'async function fetchRows() { try { return await db.all(); } catch { return []; } } async function f() { const rows = await fetchRows(); await deleteMissing(rows); }',
    ],
    [
      'mapped empty fallback preserves emptiness',
      'async function run() { const rows = await list().catch(() => []); const normalized = rows.map(normalize); return replaceSnapshot(normalized); }',
    ],
    [
      'filtered empty fallback preserves emptiness',
      'async function run() { const rows = await list().catch((e) => { return []; }); const copy = rows.filter(Boolean); return replaceSnapshot(copy); }',
    ],
    [
      'nested inside options object passed to syncAll',
      'async function run() { const items = await fetchRemote().catch(() => []); await syncAll({ items }); }',
    ],
    [
      'computed member access for catch and replaceSnapshot',
      'async function run() { const rows = await list()["catch"](() => []); return store["replaceSnapshot"](rows); }',
    ],
    [
      'prune and removeMissing calls',
      'async function run() { const active = await fetchActive().catch(() => []); await pruneStale(active); }',
    ],
  ];

  for (const [label, code] of failingCases) {
    const diagnostics = lint(code);
    assert.equal(diagnostics.length, 1, `Expected 1 diagnostic for: ${label}`);
    assert.match(diagnostics[0].message, /authoritative empty snapshot/u);
  }
});

test('allows non-destructive consumers, propagated errors, string replaceAll, and pure helpers', () => {
  const passingCases = [
    [
      'UI placeholder consumer',
      'async function run() { const rows = await list().catch(() => []); return showPlaceholder(rows); }',
    ],
    [
      'rendering fallback array',
      'async function f() { const rows = await load().catch(() => []); render(rows); }',
    ],
    [
      'rethrowing error in .catch()',
      'async function f() { const rows = await load().catch((e) => { throw e; }); await store.replaceAll(rows); }',
    ],
    [
      'rethrowing error in try/catch helper',
      'async function read() { try { return await list(); } catch (e) { throw e; } } async function run() { const rows = await read(); return replaceSnapshot(rows); }',
    ],
    [
      'pure locally-defined projection helper',
      'function reconcileCount(rows) { return rows.length; } async function run() { const rows = await list().catch(() => []); return reconcileCount(rows); }',
    ],
    [
      'passing an unrelated variable to reconcileItems',
      'async function f() { const rows = await load().catch(() => []); await reconcileItems(valid); }',
    ],
    [
      'String.prototype.replaceAll with two arguments',
      'async function f(text) { const rows = await load().catch(() => []); return text.replaceAll("a", rows.join(",")); }',
    ],
  ];

  for (const [label, code] of passingCases) {
    const diagnostics = lint(code);
    assert.deepEqual(diagnostics, [], `Expected 0 diagnostics for: ${label}`);
  }
});
