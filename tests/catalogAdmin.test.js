const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { after, before, describe, test } = require('node:test');
const bcrypt = require('bcrypt');
const Product = require('../models/Product');
const User = require('../models/User');
const { request, startTestApp, stopTestApp } = require('./support/app');

let context;
let adminToken;
let customerToken;

const pngBytes = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x00,
]);

describe('catalog admin', { concurrency: false }, () => {

before(async () => {
    context = await startTestApp();
    const customer = await request(context.baseUrl, '/api/auth/register', {
        method: 'POST',
        body: { name: 'Buyer', email: 'catalog-buyer@example.com', password: 'buyer-password' },
    });
    customerToken = customer.body.data.accessToken;
    await User.create({
        email: 'catalog-manager@example.com',
        name: 'Catalog Manager',
        password: await bcrypt.hash('catalog-manager-pass', 10),
        role: 'admin',
        admin: '1',
    });
    const login = await request(context.baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: 'catalog-manager@example.com', password: 'catalog-manager-pass' },
    });
    adminToken = login.body.data.accessToken;
});

after(async () => {
    await stopTestApp(context);
});

async function upload(token, bytes, type, filename, scope) {
    const form = new FormData();
    form.append('file', new Blob([bytes], { type }), filename);
    const response = await fetch(`${context.baseUrl}/api/admin/uploads?scope=${scope}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        body: form,
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
}

test('catalog terms enforce auth, unique slugs, order, and references', async () => {
    const anonymous = await request(context.baseUrl, '/api/admin/catalog/instrument-types', {
        method: 'POST',
        body: { name: 'Electric', slug: 'electric' },
    });
    const customer = await request(context.baseUrl, '/api/admin/catalog/instrument-types', {
        method: 'POST',
        token: customerToken,
        body: { name: 'Electric', slug: 'electric' },
    });
    assert.equal(anonymous.status, 401);
    assert.equal(customer.status, 403);

    const electric = await request(context.baseUrl, '/api/admin/catalog/instrument-types', {
        method: 'POST',
        token: adminToken,
        body: {
            name: 'Electric',
            slug: 'electric',
            description: 'Solid body and hollow instruments',
            translations: { vi: { name: 'Guitar dien' }, en: { name: 'Electric' } },
            sortOrder: 2,
        },
    });
    assert.equal(electric.status, 201);
    assert.equal(electric.body.data.translations.vi.name, 'Guitar dien');
    const duplicate = await request(context.baseUrl, '/api/admin/catalog/instrument-types', {
        method: 'POST',
        token: adminToken,
        body: { name: 'Electric copy', slug: 'electric' },
    });
    assert.equal(duplicate.status, 409);

    const acoustic = await request(context.baseUrl, '/api/admin/catalog/instrument-types', {
        method: 'POST',
        token: adminToken,
        body: { name: 'Acoustic', slug: 'acoustic', sortOrder: 0 },
    });
    const ordered = await request(context.baseUrl, '/api/admin/catalog/instrument-types/reorder', {
        method: 'PATCH',
        token: adminToken,
        body: { ids: [acoustic.body.data.id, electric.body.data.id] },
    });
    assert.deepEqual(ordered.body.data.map((item) => item.slug), ['acoustic', 'electric']);

    const hidden = await request(context.baseUrl, `/api/admin/catalog/instrument-types/${acoustic.body.data.id}`, {
        method: 'PATCH',
        token: adminToken,
        body: { isActive: false },
    });
    assert.equal(hidden.body.data.isActive, false);
    const publicList = await request(context.baseUrl, '/api/catalog/instrument-types');
    assert.deepEqual(publicList.body.data.map((item) => item.slug), ['electric']);

    const shape = await request(context.baseUrl, '/api/admin/catalog/body-shapes', {
        method: 'POST',
        token: adminToken,
        body: { name: 'Offset', slug: 'offset', parentId: electric.body.data.id },
    });
    const blockedParent = await request(context.baseUrl, `/api/admin/catalog/instrument-types/${electric.body.data.id}`, {
        method: 'DELETE',
        token: adminToken,
    });
    assert.equal(blockedParent.status, 409);

    const product = await request(context.baseUrl, '/api/admin/catalog/products', {
        method: 'POST',
        token: adminToken,
        body: {
            name: 'Offset electric',
            slug: 'offset-electric',
            price: 1500,
            qty: 1,
            type: 'guitar',
            instrumentTypeId: electric.body.data.id,
            bodyShapeId: shape.body.data.id,
            status: 'published',
        },
    });
    assert.equal(product.status, 201);
    assert.equal(product.body.data.instrumentType.id, electric.body.data.id);
    assert.equal(product.body.data.inventory.status, 'in_stock');

    const duplicateProduct = await request(context.baseUrl, '/api/admin/products', {
        method: 'POST',
        token: adminToken,
        body: { name: 'Another offset', slug: 'offset-electric', price: 10, qty: 1 },
    });
    assert.equal(duplicateProduct.status, 409);

    const blockedType = await request(context.baseUrl, `/api/admin/catalog/instrument-types/${electric.body.data.id}`, {
        method: 'DELETE',
        token: adminToken,
    });
    assert.equal(blockedType.status, 409);

    const draft = await request(context.baseUrl, '/api/admin/catalog/products', {
        method: 'POST',
        token: adminToken,
        body: { name: 'Hidden guitar', slug: 'hidden-guitar', price: 10, qty: 1, status: 'draft' },
    });
    const publicProducts = await request(context.baseUrl, '/api/products?search=Hidden');
    const publicDetail = await request(context.baseUrl, `/api/products/${draft.body.data.id}`);
    const adminDetail = await request(context.baseUrl, `/api/admin/catalog/products/${draft.body.data.id}`, {
        token: adminToken,
    });
    assert.equal(publicProducts.body.data.length, 0);
    assert.equal(publicDetail.status, 404);
    assert.equal(adminDetail.status, 200);
    assert.equal(adminDetail.body.data.status, 'draft');

    const blockedShape = await request(context.baseUrl, `/api/admin/catalog/body-shapes/${shape.body.data.id}`, {
        method: 'DELETE',
        token: adminToken,
    });
    assert.equal(blockedShape.status, 409);
    const cleared = await request(context.baseUrl, `/api/admin/catalog/products/${product.body.data.id}`, {
        method: 'PATCH',
        token: adminToken,
        body: { bodyShapeId: null },
    });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.body.data.bodyShape, null);
    const removedShape = await request(context.baseUrl, `/api/admin/catalog/body-shapes/${shape.body.data.id}`, {
        method: 'DELETE',
        token: adminToken,
    });
    assert.equal(removedShape.status, 200);
});

test('productType and specs persist in MongoDB and survive GET after save', async () => {
    const created = await request(context.baseUrl, '/api/admin/catalog/products', {
        method: 'POST',
        token: adminToken,
        body: {
            name: 'Custom ash T',
            status: 'published',
            productType: 'custom-order',
            description: 'Short copy',
            descriptionDetail: 'Longer copy',
            qty: 0,
            sortOrder: 4,
            specs: {
                bodyWood: 'Ash',
                neckWood: 'Maple',
                productType: 'custom-order',
            },
        },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.data.productType, 'custom-order');
    assert.equal(created.body.data.specs.bodyWood, 'Ash');
    assert.equal(created.body.data.specs.productType, undefined);

    const stored = await Product.findById(created.body.data.id).lean();
    assert.equal(stored.productType, 'custom-order');
    assert.equal(stored.specs.bodyWood, 'Ash');
    assert.equal(stored.specs.productType, undefined);
    assert.equal(stored.description, 'Short copy');
    assert.equal(stored.descriptionDetail, 'Longer copy');

    const ready = await request(context.baseUrl, `/api/admin/catalog/products/${created.body.data.id}`, {
        method: 'PATCH',
        token: adminToken,
        body: {
            productType: 'ready-stock',
            qty: 2,
            specs: { bodyWood: 'Ash', colour: 'Natural' },
        },
    });
    assert.equal(ready.status, 200);
    assert.equal(ready.body.data.productType, 'ready-stock');
    assert.equal(ready.body.data.inventory.quantity, 2);

    const reloaded = await request(context.baseUrl, `/api/admin/catalog/products/${created.body.data.id}`, {
        token: adminToken,
    });
    assert.equal(reloaded.body.data.productType, 'ready-stock');
    assert.equal(reloaded.body.data.specs.colour, 'Natural');

    const publicCustom = await request(context.baseUrl, '/api/products?productType=custom-order&search=Custom%20ash');
    const publicReady = await request(context.baseUrl, '/api/products?productType=ready-stock&search=Custom%20ash');
    assert.equal(publicCustom.body.data.length, 0);
    assert.equal(publicReady.body.data.length, 1);
    assert.equal(publicReady.body.data[0].productType, 'ready-stock');

    const invalid = await request(context.baseUrl, '/api/admin/catalog/products', {
        method: 'POST',
        token: adminToken,
        body: { name: 'Bad type', productType: 'inventory' },
    });
    assert.equal(invalid.status, 422);
});

test('series stores short description and price range without dropping existing records', async () => {
    const created = await request(context.baseUrl, '/api/admin/catalog/series', {
        method: 'POST',
        token: adminToken,
        body: {
            name: 'Player Line',
            slug: 'player-line',
            minPrice: 800,
            maxPrice: 1500,
            currency: 'USD',
            translations: {
                vi: { name: 'Player Line', description: 'Mo ta day du TIENG VIET', shortDescription: 'Dong dan thuc dung.' },
                en: { name: 'Player Line', description: 'Full English description', shortDescription: 'A practical playing instrument.' },
            },
        },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.data.minPrice, 800);
    assert.equal(created.body.data.maxPrice, 1500);
    assert.equal(created.body.data.currency, 'USD');
    assert.equal(created.body.data.translations.vi.shortDescription, 'Dong dan thuc dung.');
    assert.equal(created.body.data.translations.en.shortDescription, 'A practical playing instrument.');
    assert.equal(created.body.data.translations.vi.description, 'Mo ta day du TIENG VIET');
    assert.equal(created.body.data.translations.en.description, 'Full English description');

    const publicList = await request(context.baseUrl, '/api/catalog/series');
    const published = (publicList.body.data || []).find((item) => item.slug === 'player-line');
    assert.equal(Boolean(published), true);
    assert.equal(published.minPrice, 800);
    assert.equal(published.translations.vi.shortDescription, 'Dong dan thuc dung.');
    assert.equal(published.translations.en.shortDescription, 'A practical playing instrument.');

    const inverted = await request(context.baseUrl, `/api/admin/catalog/series/${created.body.data.id}`, {
        method: 'PATCH',
        token: adminToken,
        body: { minPrice: 2000, maxPrice: 1000 },
    });
    assert.equal(inverted.status, 422);

    const minOnly = await request(context.baseUrl, `/api/admin/catalog/series/${created.body.data.id}`, {
        method: 'PATCH',
        token: adminToken,
        body: { minPrice: 900, maxPrice: null },
    });
    assert.equal(minOnly.status, 200);
    assert.equal(minOnly.body.data.minPrice, 900);
    assert.equal(minOnly.body.data.maxPrice, null);
    assert.equal(minOnly.body.data.translations.en.shortDescription, 'A practical playing instrument.');
    assert.equal(minOnly.body.data.translations.vi.shortDescription, 'Dong dan thuc dung.');
});

test('series showHome defaults false and featured products follow series then product sort', async () => {
    const hiddenSeries = await request(context.baseUrl, '/api/admin/catalog/series', {
        method: 'POST',
        token: adminToken,
        body: { name: 'Hidden home series', slug: 'hidden-home-series', sortOrder: 0 },
    });
    assert.equal(hiddenSeries.status, 201);
    assert.equal(hiddenSeries.body.data.showHome, false);

    const firstSeries = await request(context.baseUrl, '/api/admin/catalog/series', {
        method: 'POST',
        token: adminToken,
        body: { name: 'Home series A', slug: 'home-series-a', sortOrder: 2, showHome: true },
    });
    const secondSeries = await request(context.baseUrl, '/api/admin/catalog/series', {
        method: 'POST',
        token: adminToken,
        body: { name: 'Home series B', slug: 'home-series-b', sortOrder: 1, showHome: true },
    });
    const inactiveSeries = await request(context.baseUrl, '/api/admin/catalog/series', {
        method: 'POST',
        token: adminToken,
        body: {
            name: 'Inactive home series',
            slug: 'inactive-home-series',
            sortOrder: 0,
            showHome: true,
            isActive: false,
        },
    });
    assert.equal(firstSeries.status, 201);
    assert.equal(firstSeries.body.data.showHome, true);
    assert.equal(secondSeries.body.data.showHome, true);

    const publicSeries = await request(context.baseUrl, '/api/catalog/series');
    const publicHome = publicSeries.body.data.filter((item) => item.showHome === true);
    assert.equal(publicHome.some((item) => item.slug === 'home-series-a'), true);
    assert.equal(publicHome.some((item) => item.slug === 'inactive-home-series'), false);
    assert.equal(publicSeries.body.data.some((item) => item.slug === 'hidden-home-series' && item.showHome === true), false);

    await request(context.baseUrl, '/api/admin/catalog/products', {
        method: 'POST',
        token: adminToken,
        body: {
            name: 'Later in first series',
            slug: 'later-in-first-series',
            status: 'published',
            seriesId: firstSeries.body.data.id,
            sortOrder: 2,
            image: '/uploads/guitars/later.png',
        },
    });
    const firstPick = await request(context.baseUrl, '/api/admin/catalog/products', {
        method: 'POST',
        token: adminToken,
        body: {
            name: 'First in first series',
            slug: 'first-in-first-series',
            status: 'published',
            seriesId: firstSeries.body.data.id,
            sortOrder: 1,
            image: '/uploads/guitars/first.png',
        },
    });
    const secondPick = await request(context.baseUrl, '/api/admin/catalog/products', {
        method: 'POST',
        token: adminToken,
        body: {
            name: 'Lead in second series',
            slug: 'lead-in-second-series',
            status: 'published',
            seriesId: secondSeries.body.data.id,
            sortOrder: 0,
            image: '/uploads/guitars/lead.png',
        },
    });
    await request(context.baseUrl, '/api/admin/catalog/products', {
        method: 'POST',
        token: adminToken,
        body: {
            name: 'Overflow home guitar',
            slug: 'overflow-home-guitar',
            status: 'published',
            seriesId: firstSeries.body.data.id,
            sortOrder: 3,
        },
    });
    await request(context.baseUrl, '/api/admin/catalog/products', {
        method: 'POST',
        token: adminToken,
        body: {
            name: 'Draft home guitar',
            slug: 'draft-home-guitar',
            status: 'draft',
            seriesId: secondSeries.body.data.id,
            sortOrder: 0,
        },
    });
    await request(context.baseUrl, '/api/admin/catalog/products', {
        method: 'POST',
        token: adminToken,
        body: {
            name: 'Inactive series guitar',
            slug: 'inactive-series-guitar',
            status: 'published',
            seriesId: inactiveSeries.body.data.id,
            sortOrder: 0,
        },
    });
    await request(context.baseUrl, '/api/admin/catalog/products', {
        method: 'POST',
        token: adminToken,
        body: {
            name: 'Hidden series guitar',
            slug: 'hidden-series-guitar',
            status: 'published',
            seriesId: hiddenSeries.body.data.id,
            sortOrder: 0,
        },
    });

    const featured = await request(context.baseUrl, '/api/products/featured');
    assert.equal(featured.status, 200);
    assert.deepEqual(featured.body.data.map((item) => item.name), [
        'Lead in second series',
        'First in first series',
        'Later in first series',
    ]);
    assert.equal(featured.body.data[1].image, '/uploads/guitars/first.png');
    assert.equal(featured.body.data[1].series.id, firstSeries.body.data.id);

    const turnedOff = await request(context.baseUrl, `/api/admin/catalog/series/${secondSeries.body.data.id}`, {
        method: 'PATCH',
        token: adminToken,
        body: { showHome: false },
    });
    assert.equal(turnedOff.body.data.showHome, false);
    const afterOff = await request(context.baseUrl, '/api/products/featured');
    assert.equal(afterOff.body.data.some((item) => item.id === secondPick.body.data.id), false);
    assert.equal(afterOff.body.data.some((item) => item.id === firstPick.body.data.id), true);

    const publicProduct = await request(context.baseUrl, `/api/products/${firstPick.body.data.id}`);
    assert.equal(publicProduct.status, 200);
    assert.equal(publicProduct.body.data.name, 'First in first series');

    const bySeries = await request(
        context.baseUrl,
        `/api/products?seriesId=${firstSeries.body.data.id}&sort=manual`,
    );
    assert.equal(bySeries.status, 200);
    assert.equal(bySeries.body.data.every((item) => item.series?.id === firstSeries.body.data.id), true);
    assert.equal(bySeries.body.data.some((item) => item.status === 'draft'), false);
});

test('product listing pins first, then STT, then newest createdAt, and paginates', async () => {
    const stamp = Date.now();
    const created = [];
    async function addProduct(name, fields) {
        const result = await request(context.baseUrl, '/api/admin/catalog/products', {
            method: 'POST',
            token: adminToken,
            body: {
                name,
                slug: `${name.toLowerCase().replace(/\s+/g, '-')}-${stamp}`,
                status: 'published',
                productType: 'custom-order',
                sortOrder: 0,
                description: String(stamp),
                ...fields,
            },
        });
        assert.equal(result.status, 201);
        created.push(result.body.data.id);
        return result.body.data;
    }

    const pinnedLate = await addProduct('Pinned late STT', { pin: true, sortOrder: 20 });
    const pinnedEarly = await addProduct('Pinned early STT', { pin: true, sortOrder: 1 });
    const unpinnedNew = await addProduct('Unpinned newer', { pin: false, sortOrder: 5 });
    const unpinnedOld = await addProduct('Unpinned older', { pin: false, sortOrder: 5 });
    const unpinnedMissing = await addProduct('Unpinned missing STT', { pin: false, sortOrder: 8 });
    assert.equal(pinnedEarly.pin, true);
    assert.equal(pinnedLate.pin, true);
    assert.equal(unpinnedNew.pin, false);

    const olderDoc = await Product.findById(unpinnedOld.id).select('_id');
    const newerDoc = await Product.findById(unpinnedNew.id).select('_id');
    const missingDoc = await Product.findById(unpinnedMissing.id).select('_id');
    await Product.collection.updateOne({ _id: olderDoc._id }, { $set: { createdAt: new Date('2020-01-01T00:00:00.000Z') } });
    await Product.collection.updateOne({ _id: newerDoc._id }, { $set: { createdAt: new Date('2024-06-01T00:00:00.000Z') } });
    await Product.collection.updateOne({ _id: missingDoc._id }, { $unset: { sortOrder: 1 } });

    const listed = await request(
        context.baseUrl,
        '/api/admin/catalog/products?sort=listing&search=Pinned&limit=20',
        { token: adminToken },
    );
    assert.equal(listed.status, 200);
    const pinnedNames = listed.body.data
        .filter((item) => item.id === pinnedEarly.id || item.id === pinnedLate.id)
        .map((item) => item.name);
    assert.deepEqual(pinnedNames, ['Pinned early STT', 'Pinned late STT']);

    const publicPage = await request(
        context.baseUrl,
        `/api/products?productType=custom-order&sort=listing&limit=10&page=1&search=${encodeURIComponent(String(stamp))}`,
    );
    assert.equal(publicPage.status, 200);
    assert.equal(publicPage.body.data.length <= 10, true);
    const ids = publicPage.body.data.map((item) => item.id);
    const earlyIndex = ids.indexOf(pinnedEarly.id);
    const lateIndex = ids.indexOf(pinnedLate.id);
    const newIndex = ids.indexOf(unpinnedNew.id);
    const oldIndex = ids.indexOf(unpinnedOld.id);
    const missingIndex = ids.indexOf(unpinnedMissing.id);
    assert.equal(earlyIndex >= 0 && lateIndex >= 0, true);
    assert.equal(earlyIndex < lateIndex, true);
    assert.equal(lateIndex < newIndex, true);
    assert.equal(newIndex < oldIndex, true);
    assert.equal(oldIndex < missingIndex, true);
    assert.equal(publicPage.body.data[earlyIndex].pin, true);

    const pinToggle = await request(context.baseUrl, `/api/admin/catalog/products/${unpinnedNew.id}`, {
        method: 'PATCH',
        token: adminToken,
        body: { pin: true },
    });
    assert.equal(pinToggle.status, 200);
    assert.equal(pinToggle.body.data.pin, true);
    assert.equal(pinToggle.body.data.name, 'Unpinned newer');

    const sttPatch = await request(context.baseUrl, `/api/admin/catalog/products/${unpinnedOld.id}`, {
        method: 'PATCH',
        token: adminToken,
        body: { sortOrder: 3 },
    });
    assert.equal(sttPatch.status, 200);
    assert.equal(sttPatch.body.data.sortOrder, 3);

    const invalidStt = await request(context.baseUrl, `/api/admin/catalog/products/${unpinnedOld.id}`, {
        method: 'PATCH',
        token: adminToken,
        body: { sortOrder: -1 },
    });
    assert.equal(invalidStt.status, 422);

    const customerPin = await request(context.baseUrl, `/api/admin/catalog/products/${unpinnedOld.id}`, {
        method: 'PATCH',
        token: customerToken,
        body: { pin: true },
    });
    assert.equal(customerPin.status, 403);

    const page1 = await request(
        context.baseUrl,
        '/api/admin/catalog/products?sort=listing&limit=20&page=1',
        { token: adminToken },
    );
    assert.equal(page1.status, 200);
    assert.equal(page1.body.meta.limit, 20);
    const pageSize100 = await request(
        context.baseUrl,
        '/api/admin/catalog/products?sort=listing&limit=100&page=1',
        { token: adminToken },
    );
    assert.equal(pageSize100.status, 200);
    assert.equal(pageSize100.body.meta.limit, 100);
});

test('uploads accept a real image, reject a fake image, and keep the stored path', async () => {
    const anonymous = await upload('', pngBytes, 'image/png', 'a.png', 'guitars');
    const customer = await upload(customerToken, pngBytes, 'image/png', '../secret.png', 'categories');
    assert.equal(anonymous.status, 401);
    assert.equal(customer.status, 403);

    const badScope = await upload(adminToken, pngBytes, 'image/png', 'a.png', 'secrets');
    assert.equal(badScope.status, 400);

    const fake = await upload(adminToken, Buffer.from('not-an-image'), 'image/png', 'note.png', 'guitars');
    assert.equal(fake.status, 415);

    const heicBytes = Buffer.concat([
        Buffer.alloc(4),
        Buffer.from('ftypheic', 'ascii'),
        Buffer.alloc(8),
    ]);
    const heic = await upload(adminToken, heicBytes, 'image/jpeg', 'photo.jpg', 'guitars');
    assert.equal(heic.status, 415);

    const first = await upload(adminToken, pngBytes, 'image/png', '../cover.png', 'guitars');
    assert.equal(first.status, 201);
    assert.match(first.body.data.path, /^\/uploads\/guitars\/[a-f0-9]{32}\.png$/);
    const firstFile = path.join(context.uploadsDir, first.body.data.path.replace(/^\/uploads\//, ''));
    assert.equal(fs.existsSync(firstFile), true);

    const second = await upload(adminToken, pngBytes, 'image/png', 'gallery.png', 'guitars');
    const created = await request(context.baseUrl, '/api/admin/products', {
        method: 'POST',
        token: adminToken,
        body: { name: 'Photo guitar', price: 20, qty: 1, image: first.body.data.path },
    });
    const updated = await request(context.baseUrl, `/api/admin/products/${created.body.data.id}`, {
        method: 'PUT',
        token: adminToken,
        body: { image: second.body.data.path, images: [first.body.data.path, second.body.data.path] },
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.data.image, second.body.data.path);
    assert.equal(fs.existsSync(firstFile), true);
});

test('uploads accept a binary GLB on the models scope', async () => {
    const glbBytes = Buffer.concat([
        Buffer.from('glTF', 'ascii'),
        Buffer.from([2, 0, 0, 0, 12, 0, 0, 0]),
    ]);
    const asImage = await upload(adminToken, glbBytes, 'model/gltf-binary', 'body.glb', 'guitars');
    assert.equal(asImage.status, 415);

    const fake = await upload(adminToken, Buffer.from('not-a-glb'), 'model/gltf-binary', 'body.glb', 'models');
    assert.equal(fake.status, 415);

    const ok = await upload(adminToken, glbBytes, 'model/gltf-binary', 'body.glb', 'models');
    assert.equal(ok.status, 201);
    assert.match(ok.body.data.path, /^\/uploads\/models\/[a-f0-9]{32}\.glb$/);
    const stored = path.join(context.uploadsDir, ok.body.data.path.replace(/^\/uploads\//, ''));
    assert.equal(fs.existsSync(stored), true);

    const octet = await upload(adminToken, glbBytes, 'application/octet-stream', 'neck.glb', 'models');
    assert.equal(octet.status, 201);
    assert.match(octet.body.data.path, /^\/uploads\/models\/[a-f0-9]{32}\.glb$/);
});

});
