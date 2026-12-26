const assert = require('node:assert/strict');
const { after, afterEach, before, describe, test } = require('node:test');
const PageView = require('../models/PageView');
const {
    isPublicIp,
    visitorIp,
} = require('../utils/analyticsClient');
const { resetGeoCache, resolveCountry } = require('../services/geoLocation');
const { request, startTestApp, stopTestApp } = require('./support/app');

const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36';
const PUBLIC_IP = '8.8.8.8';

function reqWith(headers) {
    return { headers };
}

function jsonResponse(status, body) {
    return {
        ok: status >= 200 && status < 300,
        status,
        async json() {
            return body;
        },
    };
}

describe('analytics geolocation', { concurrency: false }, () => {
    const originalFetch = global.fetch;
    let fetchCalls;

    before(() => {
        fetchCalls = [];
    });

    afterEach(() => {
        global.fetch = originalFetch;
        resetGeoCache();
        fetchCalls = [];
    });

    after(() => {
        global.fetch = originalFetch;
        resetGeoCache();
    });

    test('accepts a public IP from the Railway public edge', () => {
        const ip = visitorIp(reqWith({
            host: 'timbowebapi.up.railway.app',
            'x-railway-edge': 'sin1',
            'x-real-ip': PUBLIC_IP,
        }));
        assert.equal(ip, PUBLIC_IP);
        assert.equal(isPublicIp(ip), true);
    });

    test('rejects a private IP from Railway private networking', () => {
        const ip = visitorIp(reqWith({
            host: 'timbowebapi.railway.internal',
            'x-railway-edge': 'sin1',
            'x-real-ip': '10.0.0.8',
        }));
        assert.equal(ip, '');
        assert.equal(isPublicIp('10.0.0.8'), false);
        assert.equal(isPublicIp('fd12:3456:789a::1'), false);
    });

    test('rejects carrier-grade NAT 100.64.0.0/10', () => {
        assert.equal(isPublicIp('100.64.0.1'), false);
        assert.equal(isPublicIp('100.127.255.255'), false);
        const ip = visitorIp(reqWith({
            host: 'timbowebapi.up.railway.app',
            'x-railway-edge': 'sin1',
            'x-real-ip': '100.64.0.1',
        }));
        assert.equal(ip, '');
    });

    test('ignores a spoofed X-Real-IP without a Railway edge header', () => {
        const ip = visitorIp(reqWith({
            host: 'timbowebapi.up.railway.app',
            'x-real-ip': PUBLIC_IP,
            'x-forwarded-for': PUBLIC_IP,
            'cf-ipcountry': 'VN',
        }));
        assert.equal(ip, '');
    });

    test('marks lookup unavailable when the Railway edge header is missing', () => {
        const ip = visitorIp(reqWith({
            host: 'timbowebapi.up.railway.app',
            'x-real-ip': PUBLIC_IP,
        }));
        assert.equal(ip, '');
    });

    test('reads a valid country from ipapi', async () => {
        global.fetch = async (url, options) => {
            fetchCalls.push({ url: String(url), headers: options.headers });
            return jsonResponse(200, { country_code: 'VN', country: 'VN' });
        };
        const code = await resolveCountry(reqWith({
            host: 'timbowebapi.up.railway.app',
            'x-railway-edge': 'sin1',
            'x-real-ip': PUBLIC_IP,
        }), { analyticsGeoProvider: 'ipapi', analyticsIpapiKey: 'test-key' });
        assert.equal(code, 'VN');
        assert.equal(fetchCalls.length, 1);
        assert.equal(fetchCalls[0].headers['User-Agent'], 'PhanQuanGuitarsAnalytics/1.0');
        assert.equal(fetchCalls[0].url.includes('key=test-key'), true);
        assert.equal(fetchCalls[0].url.includes(PUBLIC_IP), true);
    });

    test('treats ipapi 429 as an unresolved lookup', async () => {
        global.fetch = async () => jsonResponse(429, { error: true, reason: 'RateLimited' });
        const code = await resolveCountry(reqWith({
            host: 'timbowebapi.up.railway.app',
            'x-railway-edge': 'sin1',
            'x-real-ip': PUBLIC_IP,
        }), { analyticsGeoProvider: 'ipapi' });
        assert.equal(code, null);
    });

    test('treats an ipapi timeout as an unresolved lookup', async () => {
        global.fetch = (url, options) => new Promise((_, reject) => {
            options.signal.addEventListener('abort', () => {
                const error = new Error('aborted');
                error.name = 'AbortError';
                reject(error);
            });
        });
        const code = await resolveCountry(reqWith({
            host: 'timbowebapi.up.railway.app',
            'x-railway-edge': 'sin1',
            'x-real-ip': PUBLIC_IP,
        }), { analyticsGeoProvider: 'ipapi', analyticsGeoTimeoutMs: 20 });
        assert.equal(code, null);
    });

    test('treats an ipapi payload error as an unresolved lookup', async () => {
        global.fetch = async () => jsonResponse(200, { error: true, reason: 'Reserved IP Address' });
        const code = await resolveCountry(reqWith({
            host: 'timbowebapi.up.railway.app',
            'x-railway-edge': 'sin1',
            'x-real-ip': PUBLIC_IP,
        }), { analyticsGeoProvider: 'ipapi' });
        assert.equal(code, null);
    });

    test('does not look up an invalid IP', async () => {
        global.fetch = async () => {
            fetchCalls.push('called');
            return jsonResponse(200, { country_code: 'VN' });
        };
        assert.equal(isPublicIp('not-an-ip'), false);
        const code = await resolveCountry(reqWith({
            host: 'timbowebapi.up.railway.app',
            'x-railway-edge': 'sin1',
            'x-real-ip': 'not-an-ip',
        }), { analyticsGeoProvider: 'ipapi' });
        assert.equal(code, null);
        assert.equal(fetchCalls.length, 0);
    });

    test('caches a successful lookup and does not cache a failure as success', async () => {
        let calls = 0;
        global.fetch = async () => {
            calls += 1;
            if (calls === 1) return jsonResponse(200, { country_code: 'US' });
            return jsonResponse(429, { error: true, reason: 'RateLimited' });
        };
        const headers = {
            host: 'timbowebapi.up.railway.app',
            'x-railway-edge': 'sin1',
            'x-real-ip': PUBLIC_IP,
        };
        const first = await resolveCountry(reqWith(headers), { analyticsGeoProvider: 'ipapi' });
        const second = await resolveCountry(reqWith(headers), { analyticsGeoProvider: 'ipapi' });
        assert.equal(first, 'US');
        assert.equal(second, 'US');
        assert.equal(calls, 1);

        resetGeoCache();
        global.fetch = async () => {
            calls += 1;
            return jsonResponse(429, { error: true, reason: 'RateLimited' });
        };
        const failed = await resolveCountry(reqWith(headers), { analyticsGeoProvider: 'ipapi' });
        const failedAgain = await resolveCountry(reqWith(headers), { analyticsGeoProvider: 'ipapi' });
        assert.equal(failed, null);
        assert.equal(failedAgain, null);
        assert.equal(calls, 2);
    });
});

describe('analytics geolocation persistence', { concurrency: false }, () => {
    const originalFetch = global.fetch;
    let context;

    before(async () => {
        context = await startTestApp({
            analyticsLookupCountry: null,
            analyticsGeoProvider: 'ipapi',
            analyticsGeoTimeoutMs: 30,
        });
    });

    after(async () => {
        global.fetch = originalFetch;
        resetGeoCache();
        await stopTestApp(context);
    });

    afterEach(() => {
        global.fetch = originalFetch;
        resetGeoCache();
    });

    async function track(visitorId) {
        return request(context.baseUrl, '/api/analytics/track', {
            method: 'POST',
            headers: {
                'user-agent': BROWSER_UA,
                host: 'timbowebapi.up.railway.app',
                'x-railway-edge': 'sin1',
                'x-real-ip': PUBLIC_IP,
            },
            body: { path: '/about', visitorId },
        });
    }

    function mockIpapi(handler) {
        global.fetch = async (url, options) => {
            const href = String(url);
            if (href.startsWith(context.baseUrl)) return originalFetch(url, options);
            return handler(href, options);
        };
    }

    test('stores a resolved country and keeps page views when lookup fails', async () => {
        mockIpapi(async () => jsonResponse(200, { country_code: 'VN' }));
        const resolved = await track('visitor-geo-success');
        assert.equal(resolved.status, 204);

        resetGeoCache();
        mockIpapi(async () => jsonResponse(429, { error: true, reason: 'RateLimited' }));
        const failed = await track('visitor-geo-failure');
        assert.equal(failed.status, 204);

        const stored = await PageView.find({}).sort({ visitedAt: 1 }).lean();
        assert.equal(stored.length, 2);
        assert.equal(stored[0].countryCode, 'VN');
        assert.equal(stored[1].countryCode, null);
        assert.equal(stored.some((row) => row.countryCode === 'ZZ'), false);
        assert.equal(JSON.stringify(stored).includes(PUBLIC_IP), false);
    });
});
