const crypto = require('crypto');
const ipaddr = require('ipaddr.js');

const BOT_PATTERN = /bot|crawler|spider|crawling|preview|slurp|facebookexternalhit|pingdom|uptimerobot|healthcheck|health-check|kube-probe|railway|render-health|monitor|headless|phantom|selenium|puppeteer|playwright|lighthouse|pagespeed|gtmetrix|statuscake|site24x7|ahrefs|semrush|mj12bot|dotbot|petalbot|bytespider|gptbot|claudebot|applebot|bingpreview|yandex|baiduspider|duckduckbot/i;

const VISITOR_ID = /^[a-zA-Z0-9_-]{8,80}$/;
const ASSET_PATH = /\.(?:js|css|map|png|jpe?g|webp|gif|svg|ico|woff2?|ttf|glb|gltf|mp4|webm)$/i;

function normalizeIp(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    const unbracketed = raw.startsWith('[') && raw.endsWith(']') ? raw.slice(1, -1) : raw;
    if (unbracketed.toLowerCase().startsWith('::ffff:')) return unbracketed.slice(7);
    return unbracketed;
}

function parseIp(value) {
    const raw = normalizeIp(value);
    if (!raw || raw.includes(',') || !ipaddr.isValid(raw)) return null;
    let addr = ipaddr.parse(raw);
    if (addr.kind() === 'ipv6' && addr.isIPv4MappedAddress()) {
        addr = addr.toIPv4Address();
    }
    return addr;
}

function canonicalIp(value) {
    const addr = parseIp(value);
    return addr ? addr.toString() : '';
}

function isPublicIp(value) {
    const addr = parseIp(value);
    return Boolean(addr && addr.range() === 'unicast');
}

function isPrivateIp(ip) {
    return !isPublicIp(ip);
}

function requestHost(req) {
    return String(req?.headers?.host || '').split(':')[0].trim().toLowerCase();
}

function isRailwayPrivateHost(req) {
    const host = requestHost(req);
    return host === 'railway.internal' || host.endsWith('.railway.internal');
}

function isRailwayPublicEdge(req) {
    const edge = String(req?.headers?.['x-railway-edge'] || '').trim();
    return Boolean(edge) && !isRailwayPrivateHost(req);
}

function visitorIp(req) {
    if (!isRailwayPublicEdge(req)) return '';
    const forwarded = req?.headers?.['x-real-ip'];
    if (typeof forwarded !== 'string') return '';
    const ip = canonicalIp(forwarded);
    return isPublicIp(ip) ? ip : '';
}

function clientIp(req) {
    return visitorIp(req);
}

function isBotUserAgent(userAgent) {
    const value = String(userAgent || '').trim();
    if (!value) return true;
    return BOT_PATTERN.test(value);
}

function deviceTypeFromUserAgent(userAgent) {
    const value = String(userAgent || '');
    if (!value) return 'unknown';
    if (/ipad|tablet|kindle|silk|(android(?!.*mobile))/i.test(value)) return 'tablet';
    if (/mobi|iphone|ipod|android/i.test(value)) return 'mobile';
    return 'desktop';
}

function normalizePagePath(raw) {
    if (typeof raw !== 'string') return '';
    let path = raw.trim();
    if (!path.startsWith('/') || path.startsWith('//') || path.length > 300) return '';
    path = path.split('?')[0].split('#')[0];
    if (!path.startsWith('/')) return '';
    if (path.length > 1) path = path.replace(/\/+$/, '');
    if (path.startsWith('/admin') || path.startsWith('/api') || path.startsWith('/uploads')) return '';
    if (ASSET_PATH.test(path)) return '';
    return path || '/';
}

function validVisitorId(value) {
    return typeof value === 'string' && VISITOR_ID.test(value);
}

function hashVisitorId(visitorId, secret) {
    return crypto.createHmac('sha256', String(secret || 'analytics')).update(String(visitorId)).digest('hex');
}

function displayCountryCode(value) {
    return normalizeCountryCode(value) || 'ZZ';
}

function countryName(code) {
    const display = displayCountryCode(code);
    if (display === 'ZZ') return 'Unknown';
    try {
        return new Intl.DisplayNames(['en'], { type: 'region' }).of(display) || display;
    } catch {
        return display;
    }
}

function normalizeCountryCode(value) {
    const code = String(value || '').trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(code) || code === 'XX' || code === 'T1' || code === 'ZZ') return '';
    return code;
}

function unresolvedCountryClause() {
    return {
        $or: [
            { countryCode: null },
            { countryCode: { $exists: false } },
            { countryCode: '' },
            { countryCode: 'ZZ' },
        ],
    };
}

module.exports = {
    canonicalIp,
    clientIp,
    countryName,
    deviceTypeFromUserAgent,
    displayCountryCode,
    hashVisitorId,
    isBotUserAgent,
    isPrivateIp,
    isPublicIp,
    isRailwayPublicEdge,
    normalizeCountryCode,
    normalizeIp,
    normalizePagePath,
    unresolvedCountryClause,
    validVisitorId,
    visitorIp,
};
