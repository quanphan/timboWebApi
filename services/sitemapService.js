const CatalogTerm = require('../models/CatalogTerm');
const GalleryPost = require('../models/GalleryPost');
const Product = require('../models/Product');
const ServiceCategory = require('../models/ServiceCategory');
const ServiceItem = require('../models/ServiceItem');
const { renderSitemapXml } = require('../utils/sitemapXml');

const STATIC_PATHS = [
    '/',
    '/guitars',
    '/in-stock',
    '/services',
    '/gallery',
    '/custom-build',
    '/build-process',
    '/how-to-build',
    '/about',
    '/contact',
];

function publishedFilter() {
    return {
        $or: [
            { status: 'published' },
            { status: { $exists: false } },
            { status: null },
        ],
    };
}

function isoDate(value) {
    if (!value) return undefined;
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return undefined;
    return date.toISOString().slice(0, 10);
}

function bilingual(path, lastmod) {
    return [
        { path, lang: 'en', lastmod },
        { path, lang: 'vi', lastmod },
    ];
}

function productPath(product) {
    const type = product.productType
        || (product.specs && typeof product.specs === 'object' ? product.specs.productType : null);
    const id = String(product._id);
    if (type === 'ready-stock') {
        return `/in-stock/${product.slug || id}`;
    }
    return `/guitars/${id}`;
}

function createSitemapService() {
    return {
        async buildXml(origin) {
            const [products, series, services, serviceItems, posts] = await Promise.all([
                Product.find(publishedFilter()).select('slug productType specs updatedAt').lean(),
                CatalogTerm.find({ kind: 'series', isActive: { $ne: false } }).select('slug updatedAt').lean(),
                ServiceCategory.find({ isActive: { $ne: false }, linkMode: { $ne: 'contact' } }).select('slug updatedAt').lean(),
                ServiceItem.find({ isActive: { $ne: false }, slug: { $nin: [null, ''] } }).select('slug updatedAt').lean(),
                GalleryPost.find({ status: 'published' }).select('_id updatedAt publishedAt').lean(),
            ]);

            const seen = new Set();
            const paths = [];
            function add(path, lastmod) {
                if (!path || seen.has(path)) return;
                seen.add(path);
                paths.push(...bilingual(path, lastmod));
            }

            STATIC_PATHS.forEach((path) => add(path));
            products.forEach((item) => add(productPath(item), isoDate(item.updatedAt)));
            series.forEach((item) => {
                if (item.slug) add(`/series/${item.slug}`, isoDate(item.updatedAt));
            });
            services.forEach((item) => {
                if (item.slug) add(`/services/${item.slug}`, isoDate(item.updatedAt));
            });
            serviceItems.forEach((item) => {
                if (item.slug) add(`/services/${item.slug}`, isoDate(item.updatedAt));
            });
            posts.forEach((item) => add(`/gallery/${item._id}`, isoDate(item.updatedAt || item.publishedAt)));

            return renderSitemapXml(paths, origin);
        },
    };
}

module.exports = { createSitemapService };
