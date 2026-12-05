import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { ORIGIN, pages, routes } from './agent-content.mjs';
import { markdownPathFor } from './agent-surfaces/http.mjs';
import { buildStaticSite } from './build-static-site.mjs';

test('release contains static public pages, discovery and media without runtime code or trackers', async t => {
  const parent = await mkdtemp(join(tmpdir(), 'song-gallery-test-'));
  t.after(() => rm(parent, { recursive: true }));
  const configPath = await buildStaticSite(parent);
  const config = JSON.parse(await readFile(configPath, 'utf8'));
  const sourceConfig = JSON.parse(await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
  assert.deepEqual(config, {
    name: sourceConfig.name, routes: sourceConfig.routes, compatibility_date: sourceConfig.compatibility_date,
    assets: { directory: './public', not_found_handling: '404-page' },
  });
  const site = join(dirname(configPath), 'public');
  const get = path => readFile(join(site, path), 'utf8');
  const filenames = await readdir(site, { recursive: true });
  assert.equal(filenames.some(path => /(^|\/)(?:\.|tools\/|tests\/|artifacts\/|AGENTS\.md|wrangler\.json)/.test(path)), false);
  for (const path of filenames.filter(path => /\.(?:html|js)$/.test(path))) {
    assert.doesNotMatch(await get(path), /health\.sassmaker\.com|ingest\.sassmaker\.com|clarity\.ms|appHealth|sendBeacon|(?:import|href=).*?(?:app-health|clarity)\.js/, path);
  }
  const redirects = new Set((await get('_redirects')).trim().split('\n'));
  for (const path of routes) {
    const md = markdownPathFor(path);
    const alias = '/api/md' + path;
    assert.equal(await get(md), pages[path], path);
    const html = await get(path + 'index.html');
    assert.ok(html.includes('type="text/markdown" href="' + ORIGIN + md + '"'), path);
    const original = await readFile(new URL('..' + path + 'index.html', import.meta.url), 'utf8');
    assert.equal(html.replace(/<meta name="ai-summary"[^>]*><link rel="alternate" type="text\/markdown"[^>]*>(?=<\/head>)/, ''), original);
    for (const from of [alias, alias.slice(0, -1)]) assert.ok(redirects.has(from + ' ' + md + ' 200'), from);
  }
  assert.ok(redirects.has('/api/ai /api-ai.json 200'));
  assert.ok(redirects.has('/api/md/_catalog /_catalog.json 200'));
  assert.equal(JSON.parse(await get('api-ai.json')).markdown.negotiation, false);
  assert.deepEqual(JSON.parse(await get('_catalog.json')).map(entry => entry.path), routes);
  for (const file of ['openapi.json', 'llms.txt', 'llms-full.txt', 'ai.txt', 'robots.txt', 'sitemap.xml', '404.html', 'og-image.png']) {
    assert.ok(filenames.includes(file), file);
  }
});
