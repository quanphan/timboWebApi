#!/usr/bin/env node
/**
 * Adds public slugs to service items that do not have one.
 * Uses English (or Vietnamese) titles. Does not change titles, HTML, or images.
 *
 * Dry run (default): node scripts/migrateServiceItemSlugs.js
 * Apply:             node scripts/migrateServiceItemSlugs.js --execute
 */
const mongoose = require('mongoose');
const { getConfig } = require('../config/env');
const ServiceCategory = require('../models/ServiceCategory');
const ServiceItem = require('../models/ServiceItem');

function slugifyTitle(value) {
    return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/gi, 'd')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 80);
}

async function main() {
    const execute = process.argv.includes('--execute');
    const config = getConfig();
    await mongoose.connect(config.mongoUri, { dbName: config.dbName });
    const categories = await ServiceCategory.find({}).select('slug').lean();
    const used = new Set(categories.map((item) => item.slug).filter(Boolean));
    const items = await ServiceItem.find({}).select('title translations slug').lean();
    items.forEach((item) => {
        if (item.slug) used.add(item.slug);
    });
    const planned = [];
    for (const item of items) {
        if (item.slug) continue;
        const title = (item.translations && item.translations.en && item.translations.en.title)
            || item.title
            || (item.translations && item.translations.vi && item.translations.vi.title)
            || String(item._id);
        let base = slugifyTitle(title) || `service-${String(item._id).slice(-6)}`;
        let slug = base;
        let n = 2;
        while (used.has(slug)) {
            slug = `${base}-${n}`.slice(0, 80);
            n += 1;
        }
        used.add(slug);
        planned.push({ id: String(item._id), title, slug });
        if (execute) {
            await ServiceItem.updateOne({ _id: item._id }, { $set: { slug } });
        }
    }
    console.log(JSON.stringify({ execute, updated: planned.length, planned }, null, 2));
    await mongoose.disconnect();
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
