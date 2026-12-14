const mongoose = require('mongoose');

const localeSchema = new mongoose.Schema({
    title: { type: String, default: null, maxlength: 160 },
    html: { type: String, default: null, maxlength: 20000 },
    introduction: { type: String, default: null, maxlength: 20000 },
    included: { type: String, default: null, maxlength: 20000 },
    materials: { type: String, default: null, maxlength: 20000 },
    duration: { type: String, default: null, maxlength: 200 },
    notes: { type: String, default: null, maxlength: 2000 },
}, { _id: false });

const processStepLocaleSchema = new mongoose.Schema({
    title: { type: String, default: null, maxlength: 160 },
    description: { type: String, default: null, maxlength: 2000 },
}, { _id: false });

const processStepSchema = new mongoose.Schema({
    id: { type: String, required: true, maxlength: 40 },
    sortOrder: { type: Number, default: 0 },
    imagePath: { type: String, default: null, maxlength: 240 },
    translations: {
        vi: { type: processStepLocaleSchema, default: undefined },
        en: { type: processStepLocaleSchema, default: undefined },
    },
}, { _id: false });

const galleryCaptionSchema = new mongoose.Schema({
    caption: { type: String, default: null, maxlength: 240 },
}, { _id: false });

const galleryImageSchema = new mongoose.Schema({
    path: { type: String, required: true, maxlength: 240 },
    sortOrder: { type: Number, default: 0 },
    translations: {
        vi: { type: galleryCaptionSchema, default: undefined },
        en: { type: galleryCaptionSchema, default: undefined },
    },
}, { _id: false });

const optionNameLocaleSchema = new mongoose.Schema({
    name: { type: String, default: null, maxlength: 80 },
}, { _id: false });

const optionLabelLocaleSchema = new mongoose.Schema({
    label: { type: String, default: null, maxlength: 80 },
}, { _id: false });

const optionValueSchema = new mongoose.Schema({
    id: { type: String, required: true, maxlength: 40 },
    label: { type: String, required: true, maxlength: 80 },
    translations: {
        vi: { type: optionLabelLocaleSchema, default: undefined },
        en: { type: optionLabelLocaleSchema, default: undefined },
    },
    price: { type: Number, default: null, min: 0 },
}, { _id: false });

const optionGroupSchema = new mongoose.Schema({
    id: { type: String, required: true, maxlength: 40 },
    name: { type: String, required: true, maxlength: 80 },
    translations: {
        vi: { type: optionNameLocaleSchema, default: undefined },
        en: { type: optionNameLocaleSchema, default: undefined },
    },
    values: { type: [optionValueSchema], default: [] },
}, { _id: false });

const variantPriceSchema = new mongoose.Schema({
    valueIds: { type: [String], default: [] },
    price: { type: Number, required: true, min: 0 },
}, { _id: false });

const serviceItemSchema = new mongoose.Schema({
    categoryId: { type: mongoose.Schema.Types.ObjectId, ref: 'ServiceCategory', required: true },
    slug: { type: String, default: null, maxlength: 80 },
    title: { type: String, required: true, maxlength: 160 },
    translations: {
        vi: { type: localeSchema, default: undefined },
        en: { type: localeSchema, default: undefined },
    },
    imagePath: { type: String, default: null, maxlength: 240 },
    imagePaths: { type: [String], default: [] },
    price: { type: Number, default: null, min: 0 },
    currency: { type: String, default: null, maxlength: 8 },
    optionGroups: { type: [optionGroupSchema], default: [] },
    variantPrices: { type: [variantPriceSchema], default: [] },
    processSteps: { type: [processStepSchema], default: [] },
    gallery: { type: [galleryImageSchema], default: [] },
    isActive: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
}, {
    collection: 'service_items',
    timestamps: true,
});

serviceItemSchema.index({ categoryId: 1, sortOrder: 1, title: 1 });
serviceItemSchema.index({ slug: 1 }, { unique: true, sparse: true });

module.exports = mongoose.model('ServiceItem', serviceItemSchema);
