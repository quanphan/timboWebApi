#!/usr/bin/env node
/**
 * Additive check for optional service detail fields.
 * Does not overwrite titles, HTML, prices, images, or options.
 *
 * Dry run (default): node scripts/migrateServiceItemDetail.js
 * Apply:             node scripts/migrateServiceItemDetail.js --execute
 */
const mongoose = require('mongoose');
const { getConfig } = require('../config/env');
const ServiceItem = require('../models/ServiceItem');

async function main() {
    const execute = process.argv.includes('--execute');
    const config = getConfig();
    await mongoose.connect(config.mongoUri, { dbName: config.dbName });
    const missing = await ServiceItem.find({
        $or: [
            { processSteps: { $exists: false } },
            { gallery: { $exists: false } },
        ],
    }).select('_id title slug processSteps gallery').lean();
    if (execute) {
        for (const item of missing) {
            const set = {};
            if (!Array.isArray(item.processSteps)) set.processSteps = [];
            if (!Array.isArray(item.gallery)) set.gallery = [];
            if (Object.keys(set).length) {
                await ServiceItem.updateOne({ _id: item._id }, { $set: set });
            }
        }
    }
    console.log(JSON.stringify({
        execute,
        itemsNeedingDefaults: missing.length,
        sample: missing.slice(0, 10).map((item) => ({ id: String(item._id), slug: item.slug, title: item.title })),
    }, null, 2));
    await mongoose.disconnect();
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
