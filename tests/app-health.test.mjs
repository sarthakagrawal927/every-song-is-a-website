import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

test('cached gallery pages can import the retired trackers without any browser or network access', async () => {
  for (const module of ['app-health', 'clarity']) {
    const source = await readFile(new URL(`../shared/${module}.js`, import.meta.url), 'utf8');
    runInNewContext(source, Object.create(null), { timeout: 100 });
  }
});
