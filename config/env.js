const path = require('path');

const LOCAL_DEV_ORIGINS = [
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:3000',
    'http://127.0.0.1:3000',
];

const PHANQUAN_GUITARS_ORIGINS = [
    'https://phanquanguitars.com',
    'https://www.phanquanguitars.com',
    'https://phanquan-guitars.netlify.app',
];

const PRODUCTION_FRONTEND_ORIGIN = 'https://phanquanguitars.com';

function normalizePublicBaseUrl(value) {
    const text = String(value || '').trim().replace(/\/+$/, '');
    if (!text || /[\r\n\s]/.test(text)) return '';
    try {
        const url = new URL(text);
        if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
        if (url.username || url.password || url.search || url.hash) return '';
        return url.origin;
    } catch {
        return '';
    }
}

function uniqueOrigins(origins) {
    const seen = new Set();
    const unique = [];
    for (const origin of origins) {
        if (!origin || seen.has(origin)) continue;
        seen.add(origin);
        unique.push(origin);
    }
    return unique;
}

function describeSecret(value) {
    const text = value == null ? '' : String(value);
    return {
        present: text.length > 0,
        lengthOk: text.length >= 16,
    };
}

function getConfig(env = process.env) {
    const nodeEnv = env.NODE_ENV || 'development';
    if (!['development', 'test', 'production'].includes(nodeEnv)) {
        throw new Error('NODE_ENV must be development, test, or production.');
    }

    const rawPort = env.PORT === undefined || env.PORT === '' ? '5050' : String(env.PORT);
    if (!/^\d+$/.test(rawPort)) {
        throw new Error('PORT must be an integer between 1 and 65535.');
    }
    const port = Number(rawPort);
    if (port < 1 || port > 65535) {
        throw new Error('PORT must be an integer between 1 and 65535.');
    }

    const corsOrigins = String(env.CORS_ORIGIN ?? '')
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean);

    if (corsOrigins.includes('*')) {
        throw new Error('CORS_ORIGIN must list explicit origins.');
    }
    const warnings = [];
    const baseOrigins = corsOrigins.length > 0
        ? corsOrigins
        : (nodeEnv === 'production' ? [] : [...LOCAL_DEV_ORIGINS]);
    const allowedOrigins = uniqueOrigins([...baseOrigins, ...PHANQUAN_GUITARS_ORIGINS]);

    const jwtSecret = env.JWT_SECRET || '';
    const refreshSecret = env.REFRESH_SECRET || '';
    if (nodeEnv !== 'test') {
        if (jwtSecret.length < 16) {
            throw new Error('JWT_SECRET must be set to a long random value.');
        }
        if (refreshSecret.length < 16) {
            throw new Error('REFRESH_SECRET must be set to a long random value.');
        }
        if (!env.MONGO_URI) {
            throw new Error('MONGO_URI is required.');
        }
    }

    const uploadsDir = env.UPLOADS_DIR
        ? path.resolve(env.UPLOADS_DIR)
        : path.join(__dirname, '..', 'uploads');
    const galleryDir = env.GALLERY_UPLOAD_DIR
        ? path.resolve(env.GALLERY_UPLOAD_DIR)
        : path.join(uploadsDir, 'gallery');

    return {
        nodeEnv,
        port,
        mongoUri: env.MONGO_URI || '',
        dbName: env.DB_NAME || 'timbowebdata',
        jwtSecret: jwtSecret || 'test-jwt-secret-value',
        refreshSecret: refreshSecret || 'test-refresh-secret-value',
        accessTtl: env.ACCESS_TOKEN_TTL || '15m',
        refreshTtlMs: Number(env.REFRESH_TOKEN_TTL_MS || 24 * 60 * 60 * 1000),
        corsOrigins: allowedOrigins,
        trustProxy: env.TRUST_PROXY === undefined || env.TRUST_PROXY === ''
            ? Boolean(env.RAILWAY_ENVIRONMENT || env.RAILWAY_PROJECT_ID)
            : env.TRUST_PROXY === 'true' || env.TRUST_PROXY === '1',
        warnings,
        jsonBodyLimit: '100kb',
        uploadsDir,
        galleryDir,
        galleryImageMaxBytes: Number(env.GALLERY_IMAGE_MAX_BYTES || 8 * 1024 * 1024),
        galleryVideoMaxBytes: Number(env.GALLERY_VIDEO_MAX_BYTES || 50 * 1024 * 1024),
        rateLimitEnabled: nodeEnv !== 'test',
        googleClientId: env.GOOGLE_CLIENT_ID || '',
        resendApiKey: String(env.RESEND_API_KEY || '').trim(),
        notificationEmail: String(env.NOTIFICATION_EMAIL || '').trim(),
        emailFrom: String(env.EMAIL_FROM || '').trim(),
        publicBaseUrl: normalizePublicBaseUrl(env.PUBLIC_BASE_URL),
        frontendBaseUrl: normalizePublicBaseUrl(env.FRONTEND_BASE_URL)
            || (nodeEnv === 'production' ? PRODUCTION_FRONTEND_ORIGIN : ''),
        analyticsEnabled: env.ANALYTICS_ENABLED !== 'false' && env.ANALYTICS_ENABLED !== '0',
        analyticsGeoProvider: String(env.ANALYTICS_GEO_PROVIDER || 'ipapi').trim().toLowerCase(),
        analyticsCountryHeader: String(env.ANALYTICS_COUNTRY_HEADER || '').trim().toLowerCase(),
        analyticsTimeZone: String(env.ANALYTICS_TIMEZONE || 'Asia/Ho_Chi_Minh').trim() || 'Asia/Ho_Chi_Minh',
        analyticsVisitorSecret: String(env.ANALYTICS_VISITOR_SECRET || jwtSecret || '').trim(),
        analyticsIpapiKey: String(env.ANALYTICS_IPAPI_KEY || '').trim(),
        analyticsGeoTimeoutMs: 2500,
    };
}

module.exports = { describeSecret, getConfig };
