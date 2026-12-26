const { isPrivateIp, normalizeCountryCode } = require('../utils/analyticsClient');

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const cache = new Map();

function cached(ip) {
    const hit = cache.get(ip);
    if (!hit) return null;
    if (hit.expiresAt < Date.now()) {
        cache.delete(ip);
        return null;
    }
    return hit.value;
}

function remember(ip, value) {
    cache.set(ip, { value, expiresAt: Date.now() + CACHE_TTL_MS });
    if (cache.size > 5000) {
        const first = cache.keys().next().value;
        cache.delete(first);
    }
}

function headerCountry(req, config) {
    if (!config.trustProxy) return '';
    const configured = String(config.analyticsCountryHeader || '').trim().toLowerCase();
    const names = configured
        ? [configured]
        : ['cf-ipcountry', 'cloudfront-viewer-country', 'x-vercel-ip-country'];
    for (const name of names) {
        const code = normalizeCountryCode(req.headers[name]);
        if (code) return code;
    }
    return '';
}

async function fetchJson(url, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
        if (!response.ok) return null;
        return await response.json();
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

async function lookupProvider(ip, config) {
    const provider = String(config.analyticsGeoProvider || 'ipapi').toLowerCase();
    if (provider === 'none') return '';
    if (provider === 'ip-api') {
        const payload = await fetchJson(`http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,countryCode`, 2500);
        if (payload?.status === 'success') return normalizeCountryCode(payload.countryCode);
        return '';
    }
    const payload = await fetchJson(`https://ipapi.co/${encodeURIComponent(ip)}/json/`, 2500);
    return normalizeCountryCode(payload?.country_code || payload?.country);
}

async function resolveCountry(req, ip, config) {
    if (typeof config.analyticsLookupCountry === 'function') {
        const custom = normalizeCountryCode(await config.analyticsLookupCountry(ip, req));
        return custom || 'ZZ';
    }
    const fromHeader = headerCountry(req, config);
    if (fromHeader) return fromHeader;
    if (!ip || isPrivateIp(ip)) return 'ZZ';
    const hit = cached(ip);
    if (hit) return hit;
    const lookedUp = await lookupProvider(ip, config);
    const code = lookedUp || 'ZZ';
    remember(ip, code);
    return code;
}

module.exports = { resolveCountry };
