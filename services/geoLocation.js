const {
    isPublicIp,
    normalizeCountryCode,
    visitorIp,
} = require('../utils/analyticsClient');

const SUCCESS_TTL_MS = 6 * 60 * 60 * 1000;
const FAILURE_TTL_MS = 60 * 1000;
const LOOKUP_TIMEOUT_MS = 2500;
const USER_AGENT = 'PhanQuanGuitarsAnalytics/1.0';
const cache = new Map();
const inflight = new Map();

function logGeo(reason, details = {}) {
    const parts = ['[analytics-geo]', reason];
    if (details.provider) parts.push(`provider=${details.provider}`);
    if (details.status) parts.push(`status=${details.status}`);
    console.warn(parts.join(' '));
}

function cached(ip) {
    const hit = cache.get(ip);
    if (!hit) return null;
    if (hit.expiresAt < Date.now()) {
        cache.delete(ip);
        return null;
    }
    return hit;
}

function remember(ip, entry, ttlMs) {
    cache.set(ip, { ...entry, expiresAt: Date.now() + ttlMs });
    if (cache.size > 5000) {
        const first = cache.keys().next().value;
        cache.delete(first);
    }
}

function resetGeoCache() {
    cache.clear();
    inflight.clear();
}

function classifyPayloadError(payload) {
    const reason = String(payload?.reason || payload?.message || '').toLowerCase();
    if (reason.includes('ratelimit') || reason.includes('rate limit') || reason.includes('quota')) {
        return 'rate_limited';
    }
    if (reason.includes('reserved')) return 'reserved_ip';
    if (reason.includes('invalid')) return 'invalid_ip';
    return 'payload_error';
}

async function fetchIpapi(ip, config) {
    const timeoutMs = Number(config.analyticsGeoTimeoutMs) > 0
        ? Number(config.analyticsGeoTimeoutMs)
        : LOOKUP_TIMEOUT_MS;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const url = new URL(`https://ipapi.co/${encodeURIComponent(ip)}/json/`);
    const apiKey = String(config.analyticsIpapiKey || '').trim();
    if (apiKey) url.searchParams.set('key', apiKey);

    try {
        const response = await fetch(url, {
            signal: controller.signal,
            headers: {
                Accept: 'application/json',
                'User-Agent': USER_AGENT,
            },
        });
        let payload = null;
        try {
            payload = await response.json();
        } catch {
            payload = null;
        }
        if (response.status === 429) {
            return { ok: false, reason: 'rate_limited', status: 429 };
        }
        if (!response.ok) {
            return { ok: false, reason: 'http_error', status: response.status };
        }
        if (payload?.error) {
            return { ok: false, reason: classifyPayloadError(payload), status: response.status };
        }
        const code = normalizeCountryCode(payload?.country_code || payload?.country);
        if (!code) {
            return { ok: false, reason: 'invalid_response', status: response.status };
        }
        return { ok: true, code, status: response.status };
    } catch (error) {
        if (error?.name === 'AbortError') {
            return { ok: false, reason: 'timeout' };
        }
        return { ok: false, reason: 'network_error' };
    } finally {
        clearTimeout(timer);
    }
}

async function lookupProvider(ip, config) {
    const provider = String(config.analyticsGeoProvider || 'ipapi').toLowerCase();
    if (provider === 'none') return { ok: false, reason: 'provider_disabled', provider };
    if (provider !== 'ipapi') {
        logGeo('unsupported_provider', { provider });
        return { ok: false, reason: 'unsupported_provider', provider };
    }
    const result = await fetchIpapi(ip, config);
    if (!result.ok) logGeo(result.reason, { provider, status: result.status });
    return { ...result, provider };
}

async function lookupCountry(ip, config) {
    const hit = cached(ip);
    if (hit) return hit.ok ? hit.code : '';

    if (inflight.has(ip)) return inflight.get(ip);

    const pending = (async () => {
        const result = await lookupProvider(ip, config);
        if (result.ok && result.code) {
            remember(ip, { ok: true, code: result.code }, SUCCESS_TTL_MS);
            return result.code;
        }
        if (result.reason !== 'provider_disabled') {
            remember(ip, { ok: false, reason: result.reason }, FAILURE_TTL_MS);
        }
        return '';
    })().finally(() => {
        inflight.delete(ip);
    });

    inflight.set(ip, pending);
    return pending;
}

async function resolveCountry(req, config) {
    try {
        if (typeof config.analyticsLookupCountry === 'function') {
            const custom = normalizeCountryCode(await config.analyticsLookupCountry(visitorIp(req), req));
            return custom || null;
        }
        const ip = visitorIp(req);
        if (!ip || !isPublicIp(ip)) return null;
        const code = await lookupCountry(ip, config);
        return code || null;
    } catch {
        logGeo('lookup_failed', { provider: config.analyticsGeoProvider || 'ipapi' });
        return null;
    }
}

module.exports = {
    FAILURE_TTL_MS,
    SUCCESS_TTL_MS,
    resetGeoCache,
    resolveCountry,
};
