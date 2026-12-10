// Writes one static HTML page per tool and per fixed page, plus sitemap.xml and the Netlify rewrites, from public/index.html and the registry.
// Why: the app is a single-page app, but search engines and link previews read the HTML they are served. Each page below carries its own
// title, description, canonical address and Open Graph tags, and loads the same app, which then takes over.
// Run after changing the registry or index.html: npm run prerender  (npm run check fails if the files are stale)
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pub = path.join(root, 'public');

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function replaceOnce(html, pattern, replacement, label) {
  if (!pattern.test(html)) throw new Error(`index.html: cannot find ${label}`);
  return html.replace(pattern, () => replacement);
}

// The About page as static HTML, so the CV is readable without JavaScript (search engines, link previews, CV parsers).
// Mirrors renderAbout() in public/js/main.js, which replaces this markup once the app starts.
export function aboutMarkup(p) {
  const tags = (items) => `<div class="tags">${items.map((i) => `<span class="tag">${esc(i)}</span>`).join('')}</div>`;
  const section = (title, body) => `<section class="about-section"><h2>${esc(title)}</h2>${body}</section>`;
  const links = [...p.links, { label: 'Email', href: `mailto:${p.email}` }]
    .map((l) => `<a class="btn" href="${esc(l.href)}"${l.href.startsWith('http') ? ' rel="noopener noreferrer" target="_blank"' : ''}>${esc(l.label)}</a>`).join('');
  const experience = p.experience.map((x) => `<li><span class="when">${esc(x.period)}</span><div><h3>${esc(x.role)}</h3>`
    + `<p class="where">${esc([x.org, x.place].filter(Boolean).join(', '))}</p>${x.note ? `<p class="where note">${esc(x.note)}</p>` : ''}`
    + `${x.points.length ? `<ul>${x.points.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}</div></li>`).join('');
  const education = p.education.map((x) => `<li><span class="when">${esc(x.period)}</span><div><h3>${esc(x.title)}</h3><p class="where">${esc(x.org)}</p></div></li>`).join('');
  const projects = p.projects.map((x) => `<li><div><strong>${esc(x.name)}</strong><span>${esc(x.text)}</span></div>`
    + `${x.href ? `<a class="link" href="${esc(x.href)}" rel="noopener noreferrer" target="_blank">View</a>` : ''}</li>`).join('');
  return `<div class="wrap section pt">`
    + `<header class="about-hero"><span class="avatar xl"><img src="${esc(p.photo)}" alt="Portrait of ${esc(p.name)}" width="640" height="640" decoding="async"></span>`
    + `<div><h1>${esc(p.name)}</h1><p class="about-meta">${esc(p.role)}</p><p class="about-meta">${esc(p.location)}</p><div class="cta-row tight">${links}</div></div></header>`
    + `<p class="about-lead">${esc(p.headline)}</p>`
    + `<div class="about-cols"><div class="prose">${p.summary.map((t) => `<p>${esc(t)}</p>`).join('')}</div>`
    + `<aside class="glance" aria-label="Languages"><h2>Languages</h2><dl>${p.languages.map((l) => `<dt>${esc(l.name)}</dt><dd>${esc(l.level)}</dd>`).join('')}</dl></aside></div>`
    + section('Impact at a glance', `<dl class="impact">${p.impact.map((s) => `<div><dt>${esc(s.label)}</dt><dd>${esc(s.value)}</dd></div>`).join('')}</dl>`)
    + section('What I do', `<div class="focus-grid">${p.focus.map((f) => `<div class="focus"><h3>${esc(f.title)}</h3><p>${esc(f.text)}</p></div>`).join('')}</div>`)
    + section('Experience', `<ol class="timeline">${experience}</ol>`)
    + section('Education', `<ol class="timeline">${education}</ol>`)
    + section('Skills', `<div class="skills">${p.skills.map((g) => `<div><h3>${esc(g.group)}</h3>${tags(g.items)}</div>`).join('')}</div>`)
    + section('Selected certifications', tags(p.certifications))
    + section('Things I have built', `<ul class="project-list">${projects}</ul>`)
    + `</div>`;
}

// schema.org description of the person behind the About page, for search engines.
export function personLd(p, site) {
  const current = p.experience[0];
  return {
    '@context': 'https://schema.org', '@type': 'ProfilePage', url: `${site}/about`,
    mainEntity: {
      '@type': 'Person', name: p.name, jobTitle: current?.role || p.role, description: p.summary[0], image: `${site}${p.photo}`, url: `${site}/about`,
      address: { '@type': 'PostalAddress', addressLocality: p.location.split(',')[0].trim(), addressCountry: p.location.split(',').pop().trim() },
      ...(current?.org ? { worksFor: { '@type': 'Organization', name: current.org } } : {}),
      alumniOf: p.education.map((e) => ({ '@type': 'EducationalOrganization', name: e.org })),
      knowsLanguage: p.languages.map((l) => l.name),
      knowsAbout: p.skills.flatMap((g) => g.items),
      sameAs: p.links.map((l) => l.href),
    },
  };
}

export async function buildSite({ lastmod } = {}) {
  const { TOOLS, CATEGORIES } = await import(pathToFileURL(path.join(pub, 'js/registry.js')));
  const { PAGES } = await import(pathToFileURL(path.join(pub, 'js/pages.js')));
  const { profile } = await import(pathToFileURL(path.join(pub, 'js/profile.js')));
  const { buildSitemap } = await import(pathToFileURL(path.join(pub, 'js/lib/seo-files.js')));
  const template = await readFile(path.join(pub, 'index.html'), 'utf8');
  const site = /<link rel="canonical" href="(https?:\/\/[^/"]+)\/">/.exec(template)?.[1];
  if (!site) throw new Error('index.html: missing canonical link');

  const pages = [
    ...Object.entries(PAGES).map(([id, p]) => ({ id, title: p.title, desc: p.desc })),
    ...TOOLS.map((t) => ({ id: t.id, title: t.name, desc: t.desc, tool: t })),
  ];
  const taken = new Set(['index', 'css', 'js', 'img', 'icons', 'sw', 'robots', 'sitemap', 'manifest', '404', 'favicon']);
  const files = new Map();
  for (const p of pages) {
    if (taken.has(p.id)) throw new Error(`"${p.id}" clashes with a file or folder in public/`);
    taken.add(p.id);
    const title = `${p.title} · My Tools Hub`;
    const url = `${site}/${p.id}`;
    let html = template;
    html = replaceOnce(html, /<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`, '<title>');
    html = replaceOnce(html, /<meta name="description"[^>]*>/, `<meta name="description" content="${esc(p.desc)}">`, 'meta description');
    html = replaceOnce(html, /<meta property="og:title"[^>]*>/, `<meta property="og:title" content="${esc(title)}">`, 'og:title');
    html = replaceOnce(html, /<meta property="og:description"[^>]*>/, `<meta property="og:description" content="${esc(p.desc)}">`, 'og:description');
    html = replaceOnce(html, /<meta property="og:url"[^>]*>/, `<meta property="og:url" content="${url}">`, 'og:url');
    html = replaceOnce(html, /<link rel="canonical"[^>]*>/, `<link rel="canonical" href="${url}">`, 'canonical');
    if (p.tool) {
      const ld = {
        '@context': 'https://schema.org', '@type': 'WebApplication', name: p.title, description: p.desc, url,
        applicationCategory: 'UtilitiesApplication', operatingSystem: 'Any', browserRequirements: 'Requires JavaScript',
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' }, isPartOf: { '@type': 'WebSite', name: 'My Tools Hub', url: `${site}/` },
      };
      html = replaceOnce(html, /<\/head>/, `  <script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>\n</head>`, '</head>');
    }
    if (p.id === 'about') html = replaceOnce(html, /<\/head>/, `  <script type="application/ld+json">${JSON.stringify(personLd(profile, site)).replace(/</g, '\\u003c')}</script>\n</head>`, '</head>');
    // Text that is there before the script runs: what crawlers and link previews see, and a first paint for slow connections.
    html = replaceOnce(html, /<main id="main" tabindex="-1"><\/main>/,
      `<main id="main" tabindex="-1">${p.id === 'about' ? aboutMarkup(profile) : `<div class="wrap section pt"><h1>${esc(p.title)}</h1><p class="muted">${esc(p.desc)}</p></div>`}</main>`, '<main>');
    files.set(`${p.id}.html`, html);
  }

  const listed = ['/', ...pages.map((p) => `/${p.id}`)];
  const map = buildSitemap({ site, pages: listed.join('\n'), lastmod });
  files.set('sitemap.xml', map.xml);
  // Netlify already serves /name from name.html; the explicit rewrites remove any doubt and document the contract.
  files.set('_redirects', `${pages.map((p) => `/${p.id}  /${p.id}.html  200`).join('\n')}\n`);
  return { files, count: pages.length, categories: CATEGORIES.length };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let lastmod;
  try { lastmod = execFileSync('git', ['log', '-1', '--format=%cs'], { cwd: root, encoding: 'utf8' }).trim(); } catch { /* not a git checkout */ }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(lastmod || '')) lastmod = (await readFile(path.join(pub, 'sitemap.xml'), 'utf8').catch(() => '')).match(/<lastmod>([^<]+)</)?.[1];
  const { files, count } = await buildSite({ lastmod });
  for (const [name, body] of files) await writeFile(path.join(pub, name), body);
  console.log(`prerendered ${count} pages, sitemap.xml and _redirects`);
}
