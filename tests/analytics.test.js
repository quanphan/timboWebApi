const assert = require('node:assert/strict');
const { after, before, describe, test } = require('node:test');
const bcrypt = require('bcrypt');
const User = require('../models/User');
const PageView = require('../models/PageView');
const { request, startTestApp, stopTestApp } = require('./support/app');

const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36';

let context;
let adminToken;
let editorToken;

async function track(body, headers = {}) {
    return request(context.baseUrl, '/api/analytics/track', {
        method: 'POST',
        headers: { 'user-agent': BROWSER_UA, ...headers },
        body,
    });
}

describe('website analytics', { concurrency: false }, () => {
    before(async () => {
        context = await startTestApp();
        await User.create({
            username: 'phanquan',
            email: 'super@example.com',
            name: 'Phan Quan',
            password: await bcrypt.hash('super-admin-pass', 10),
            role: 'superadmin',
            admin: '0',
        });
        await User.create({
            email: 'editor@example.com',
            name: 'Editor',
            password: await bcrypt.hash('editor-pass-1', 10),
            role: 'editor',
            admin: '1',
            permissions: ['catalog.read'],
        });
        const adminLogin = await request(context.baseUrl, '/api/auth/login', {
            method: 'POST',
            body: { username: 'phanquan', password: 'super-admin-pass' },
        });
        const editorLogin = await request(context.baseUrl, '/api/auth/login', {
            method: 'POST',
            body: { email: 'editor@example.com', password: 'editor-pass-1' },
        });
        adminToken = adminLogin.body.data.accessToken;
        editorToken = editorLogin.body.data.accessToken;
    });

    after(async () => {
        await stopTestApp(context);
    });

    test('records page views and counts one visitor across routes', async () => {
        const first = await track({ path: '/guitars', visitorId: 'visitor-aaa-111' });
        const second = await track({ path: '/services', visitorId: 'visitor-aaa-111' });
        const other = await track({ path: '/guitars', visitorId: 'visitor-bbb-222' });
        assert.equal(first.status, 204);
        assert.equal(second.status, 204);
        assert.equal(other.status, 204);

        const duplicate = await track({ path: '/guitars', visitorId: 'visitor-aaa-111' });
        assert.equal(duplicate.status, 204);

        const overview = await request(context.baseUrl, '/api/admin/analytics/overview', { token: adminToken });
        assert.equal(overview.status, 200);
        assert.equal(overview.body.data.pageViews, 3);
        assert.equal(overview.body.data.uniqueVisitors, 2);
        assert.equal(overview.body.data.countries, 1);

        const stored = await PageView.find({}).lean();
        assert.equal(stored.length, 3);
        assert.equal(stored.every((row) => row.countryCode === 'VN'), true);
        assert.equal(stored.some((row) => row.visitorHash === 'visitor-aaa-111'), false);
        assert.equal(JSON.stringify(overview.body).includes('visitorHash'), false);
        assert.equal(JSON.stringify(overview.body).includes('visitorId'), false);
    });

    test('ignores bots, admin paths, and asset paths', async () => {
        const before = await PageView.countDocuments();
        const bot = await track({ path: '/about', visitorId: 'visitor-bot-333' }, { 'user-agent': 'Googlebot/2.1' });
        const admin = await track({ path: '/admin/inquiries', visitorId: 'visitor-ccc-333' });
        const asset = await track({ path: '/uploads/photo.jpg', visitorId: 'visitor-ccc-333' });
        assert.equal(bot.status, 204);
        assert.equal(admin.status, 422);
        assert.equal(asset.status, 422);
        assert.equal(await PageView.countDocuments(), before);
    });

    test('filters countries and rejects staff without analytics permission', async () => {
        const countries = await request(context.baseUrl, '/api/admin/analytics/countries?sort=pageViews', { token: adminToken });
        assert.equal(countries.status, 200);
        assert.equal(countries.body.data.items[0].countryCode, 'VN');
        assert.equal(countries.body.data.items[0].countryName, 'Vietnam');
        assert.equal(countries.body.data.totals.pageViews, 3);
        assert.equal(countries.body.data.items[0].percentage, 100);

        const filtered = await request(context.baseUrl, '/api/admin/analytics/overview?country=US', { token: adminToken });
        assert.equal(filtered.body.data.pageViews, 0);

        const timeline = await request(context.baseUrl, '/api/admin/analytics/timeline?interval=day', { token: adminToken });
        assert.equal(timeline.status, 200);
        assert.equal(timeline.body.data.items[0].pageViews, 3);

        const pages = await request(context.baseUrl, '/api/admin/analytics/top-pages', { token: adminToken });
        assert.equal(pages.body.data.items[0].path, '/guitars');

        const anonymous = await request(context.baseUrl, '/api/admin/analytics/overview');
        assert.equal(anonymous.status, 401);
        const editor = await request(context.baseUrl, '/api/admin/analytics/overview', { token: editorToken });
        assert.equal(editor.status, 403);
    });
});
