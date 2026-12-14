function escapeXml(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function loc(origin, path) {
    const base = String(origin || '').replace(/\/+$/, '');
    return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

function renderSitemapXml(paths, origin) {
    const body = paths.map((entry) => {
        const path = entry.path;
        const en = loc(origin, path);
        const vi = loc(origin, `${path}?lang=vi`);
        const lastmod = entry.lastmod ? `\n    <lastmod>${escapeXml(entry.lastmod)}</lastmod>` : '';
        const self = entry.lang === 'vi' ? vi : en;
        return `  <url>
    <loc>${escapeXml(self)}</loc>${lastmod}
    <xhtml:link rel="alternate" hreflang="en" href="${escapeXml(en)}" />
    <xhtml:link rel="alternate" hreflang="vi" href="${escapeXml(vi)}" />
    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeXml(en)}" />
  </url>`;
    }).join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${body}
</urlset>
`;
}

module.exports = { renderSitemapXml };
