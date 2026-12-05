import { copyFile, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ORIGIN, manifest, pageMetadata, pages, routes } from './agent-content.mjs';
import { buildAiTxt, buildFullMarkdown, buildMarkdownIndex, listMarkdownRoutes } from './agent-surfaces/documents.mjs';
import { discoveryLinkHeader } from './agent-surfaces/handler.mjs';
import { markdownPathFor } from './agent-surfaces/http.mjs';
import { openapi } from './agent-worker.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const sharedDirectories = ['shared', 'themes', 'footer-art'];
const publicFile = /\.(?:css|js|png|webp|jpe?g|gif|svg|woff2?|json)$/i;
const rootAsset = /^(?:404\.html|footer\.(?:js|css)|gallery(?:-footer)?\.(?:js|css)|og-image\.png|robots\.txt|sitemap\.xml|[a-f0-9]{32}\.txt)$/;

function assetHeaders() {
  const rules = [];
  const described = discoveryLinkHeader(ORIGIN);
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, HEAD', 'X-Content-Type-Options': 'nosniff' };
  const add = (path, fields, remove = []) => {
    rules.push([path, ...remove.map(name => '  ! ' + name),
      ...Object.entries(fields).map(([name, value]) => '  ' + name + ': ' + value)].join('\n'));
  };
  const canonical = url => '<' + url + '>; rel="canonical", ' + described;
  const markdown = (path, location) => add(path, {
    ...cors, 'Content-Type': 'text/markdown; charset=utf-8', 'X-Robots-Tag': 'noindex, follow',
    'Content-Location': location, Link: canonical(location),
  });
  markdown('/:slug.md', ORIGIN + '/:slug/');
  markdown('/api/md/:slug', ORIGIN + '/:slug/');
  markdown('/api/md/:slug/', ORIGIN + '/:slug/');
  for (const path of ['/api/md', '/api/md/']) markdown(path, ORIGIN + '/');
  for (const path of ['/api/ai', '/openapi.json', '/api-ai.json', '/_catalog.json']) {
    add(path, { ...cors, 'Content-Type': 'application/json; charset=utf-8', Link: described });
  }
  for (const path of ['/llms.txt', '/llms-full.txt', '/ai.txt']) {
    add(path, { ...cors, 'Content-Type': 'text/plain; charset=utf-8', Link: described });
  }
  for (const [path, md] of [['/', '/index.md'], ['/:slug/', '/:slug.md']]) {
    add(path, { Link: '<' + ORIGIN + md + '>; rel="alternate"; type="text/markdown", ' + described });
  }
  // Cloudflare appends overlapping headers. Clear wildcard values for these two exact URLs first.
  add('/index.md', { 'Content-Location': ORIGIN + '/', Link: canonical(ORIGIN + '/') }, ['Content-Location', 'Link']);
  add('/api/md/_catalog', { 'Content-Type': 'application/json; charset=utf-8', Link: described },
    ['Content-Type', 'Content-Location', 'Link', 'X-Robots-Tag']);
  return rules.join('\n\n') + '\n';
}

export async function buildStaticSite(parent) {
  await mkdir(parent, { recursive: true });
  // A fresh directory prevents a deleted song or a stray file from surviving a rebuild.
  const release = await mkdtemp(join(parent, 'static-gallery-'));
  const site = join(release, 'public');
  await mkdir(site);
  const put = async (path, content) => {
    const dest = join(site, path);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, content);
  };
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (entry.isFile() && rootAsset.test(entry.name)) await copyFile(join(root, entry.name), join(site, entry.name));
  }
  for (const directory of sharedDirectories) {
    await mkdir(join(site, directory));
    for (const entry of await readdir(join(root, directory), { withFileTypes: true })) {
      if (entry.isFile() && publicFile.test(entry.name)) {
        await copyFile(join(root, directory, entry.name), join(site, directory, entry.name));
      }
    }
  }
  const redirects = [];
  for (const path of routes) {
    const md = markdownPathFor(path);
    const html = await readFile(join(root, path, 'index.html'), 'utf8');
    const summary = pageMetadata[path].description.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
    const tags = '<meta name="ai-summary" content="' + summary + '"><link rel="alternate" type="text/markdown" href="' + ORIGIN + md + '">';
    if (!html.includes('</head>')) throw new Error('Missing document head: ' + path);
    await put(path + 'index.html', html.replace('</head>', () => tags + '</head>'));
    await put(md, pages[path]);
    const alias = '/api/md' + path;
    redirects.push(alias.slice(0, -1) + ' ' + md + ' 200', alias + ' ' + md + ' 200');
  }
  const registry = listMarkdownRoutes(manifest);
  const catalog = { ...manifest.catalog, markdown: { ...manifest.catalog.markdown, negotiation: false } };
  await put('/api-ai.json', JSON.stringify(catalog));
  await put('/_catalog.json', JSON.stringify(registry));
  await put('/openapi.json', JSON.stringify(openapi));
  await put('/llms.txt', buildMarkdownIndex(manifest, registry));
  await put('/llms-full.txt', await buildFullMarkdown(manifest, registry, path => pages[path]));
  await put('/ai.txt', buildAiTxt(manifest, registry));
  redirects.push('/api/ai /api-ai.json 200', '/api/md/_catalog /_catalog.json 200');
  await put('_redirects', redirects.join('\n') + '\n');
  await put('_headers', assetHeaders());

  // Reuse the site's existing deployment identity. The release has assets only, with no script entry point.
  const { name, compatibility_date, routes: domains } = JSON.parse(await readFile(join(root, 'wrangler.jsonc'), 'utf8'));
  const config = { name, compatibility_date, routes: domains, assets: { directory: './public', not_found_handling: '404-page' } };
  const path = join(release, 'wrangler.json');
  await writeFile(path, JSON.stringify(config, null, 2) + '\n');
  return path;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const config = await buildStaticSite(join(root, '.fleet-local'));
  console.log(relative(root, config));
}
