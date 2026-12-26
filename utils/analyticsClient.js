const crypto = require('crypto');

const BOT_PATTERN = /bot|crawler|spider|crawling|preview|slurp|facebookexternalhit|pingdom|uptimerobot|healthcheck|health-check|kube-probe|railway|render-health|monitor|headless|phantom|selenium|puppeteer|playwright|lighthouse|pagespeed|gtmetrix|statuscake|site24x7|ahrefs|semrush|mj12bot|dotbot|petalbot|bytespider|gptbot|claudebot|applebot|bingpreview|yandex|baiduspider|duckduckbot/i;

const VISITOR_ID = /^[a-zA-Z0-9_-]{8,80}$/;
const ASSET_PATH = /\.(?:js|css|map|png|jpe?g|webp|gif|svg|ico|woff2?|ttf|glb|gltf|mp4|webm)$/i;

function normalizeIp(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (raw.startsWith('::ffff:')) return raw.slice(7);
    return raw;
}

function isPrivateIp(ip) {
    const value = normalizeIp(ip);
    if (!value) return true;
    if (value === '::1' || value === '127.0.0.1') return true;
    if (value.startsWith('10.') || value.startsWith('192.168.') || value.startsWith('127.')) return true;
    if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(value)) return true;
    if (value.startsWith('fc') || value.startsWith('fd') || value.startsWith('fe80:')) return true;
    return false;
}

function clientIp(req) {
    return normalizeIp(req.ip || req.socket?.remoteAddress || '');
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

function countryName(code) {
    if (!code || code === 'ZZ') return 'Unknown';
    try {
        return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) || code;
    } catch {
        return code;
    }
}

function normalizeCountryCode(value) {
    const code = String(value || '').trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(code) || code === 'XX' || code === 'T1' || code === 'ZZ') return '';
    return code;
}

module.exports = {
    clientIp,
    countryName,
    deviceTypeFromUserAgent,
    hashVisitorId,
    isBotUserAgent,
    isPrivateIp,
    normalizeCountryCode,
    normalizeIp,
    normalizePagePath,
    validVisitorId,
};
