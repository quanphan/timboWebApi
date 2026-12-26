const mongoose = require('mongoose');

const pageViewSchema = new mongoose.Schema({
    countryCode: { type: String, required: true, uppercase: true, trim: true, maxlength: 2, default: 'ZZ' },
    pagePath: { type: String, required: true, trim: true, maxlength: 300 },
    visitorHash: { type: String, required: true, trim: true, maxlength: 64 },
    visitedAt: { type: Date, required: true, default: Date.now },
    deviceType: { type: String, enum: ['desktop', 'mobile', 'tablet', 'unknown'], default: 'unknown' },
}, { versionKey: false });

pageViewSchema.index({ visitedAt: -1 });
pageViewSchema.index({ countryCode: 1, visitedAt: -1 });
pageViewSchema.index({ pagePath: 1, visitedAt: -1 });
pageViewSchema.index({ visitorHash: 1, visitedAt: -1 });
pageViewSchema.index({ visitorHash: 1, pagePath: 1, visitedAt: -1 });

module.exports = mongoose.model('PageView', pageViewSchema);
