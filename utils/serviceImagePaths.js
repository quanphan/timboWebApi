const { ApiError } = require('./errors');

const SERVICE_ITEM_IMAGE_MAX = 5;

function readServiceImagePath(value, field = 'imagePath') {
    if (value === undefined || value === null || value === '') {
        return null;
    }
    const imagePath = String(value).trim();
    if (!imagePath.startsWith('/uploads/') || imagePath.includes('..') || imagePath.includes('\\')) {
        throw new ApiError(422, 'VALIDATION_ERROR', 'Service record is invalid.', [{
            field,
            code: 'INVALID',
            message: 'Image path must be a relative /uploads path.',
        }]);
    }
    return imagePath;
}

function presentServiceImagePaths(item) {
    const listed = Array.isArray(item && item.imagePaths) ? item.imagePaths : [];
    const fallback = item && item.imagePath ? [item.imagePath] : [];
    const seen = new Set();
    const paths = [];
    for (const value of listed.concat(fallback)) {
        const path = typeof value === 'string' ? value.trim() : '';
        if (!path || seen.has(path)) continue;
        seen.add(path);
        paths.push(path);
        if (paths.length >= SERVICE_ITEM_IMAGE_MAX) break;
    }
    return paths;
}

function readServiceImagePaths(value) {
    if (value === undefined) return undefined;
    if (value === null || value === '') return [];
    if (!Array.isArray(value)) {
        throw new ApiError(422, 'VALIDATION_ERROR', 'Service record is invalid.', [{
            field: 'imagePaths',
            code: 'INVALID',
            message: 'Images must be an array of /uploads paths.',
        }]);
    }
    if (value.length > SERVICE_ITEM_IMAGE_MAX) {
        throw new ApiError(422, 'VALIDATION_ERROR', 'Service record is invalid.', [{
            field: 'imagePaths',
            code: 'TOO_MANY',
            message: 'A service item can have at most 5 images.',
        }]);
    }
    const paths = [];
    const seen = new Set();
    value.forEach((entry, index) => {
        const path = readServiceImagePath(entry, `imagePaths.${index}`);
        if (!path || seen.has(path)) return;
        seen.add(path);
        paths.push(path);
    });
    return paths;
}

module.exports = {
    SERVICE_ITEM_IMAGE_MAX,
    presentServiceImagePaths,
    readServiceImagePath,
    readServiceImagePaths,
};
