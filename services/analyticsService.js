const PageView = require('../models/PageView');
const { ApiError } = require('../utils/errors');
const { pageMeta } = require('../utils/http');
const { parsePagination } = require('../utils/pagination');
const {
    countryName,
    deviceTypeFromUserAgent,
    displayCountryCode,
    hashVisitorId,
    isBotUserAgent,
    normalizeCountryCode,
    normalizePagePath,
    unresolvedCountryClause,
    validVisitorId,
} = require('../utils/analyticsClient');
const { resolveCountry } = require('./geoLocation');

const DEDUPE_MS = 3000;
const MAX_RANGE_DAYS = 400;

function timezoneOf(config) {
    return config.analyticsTimeZone || 'Asia/Ho_Chi_Minh';
}

function zonedParts(date, timeZone) {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
    }).formatToParts(date);
    const read = (type) => parts.find((part) => part.type === type)?.value;
    return {
        year: read('year'),
        month: read('month'),
        day: read('day'),
        hour: read('hour'),
        minute: read('minute'),
        second: read('second'),
    };
}

function zonedStart(dateText, timeZone) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateText || ''));
    if (!match) return null;
    const desired = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 0, 0, 0);
    let utc = desired;
    for (let step = 0; step < 3; step += 1) {
        const shown = zonedParts(new Date(utc), timeZone);
        const shownUtc = Date.UTC(
            Number(shown.year),
            Number(shown.month) - 1,
            Number(shown.day),
            Number(shown.hour),
            Number(shown.minute),
            Number(shown.second),
        );
        utc += desired - shownUtc;
    }
    return new Date(utc);
}

function addDays(date, days) {
    return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

function parseRange(query, config) {
    const timeZone = timezoneOf(config);
    const today = zonedParts(new Date(), timeZone);
    const todayText = `${today.year}-${today.month}-${today.day}`;
    const toText = query.to || todayText;
    const fromDefault = zonedParts(addDays(zonedStart(todayText, timeZone), -29), timeZone);
    const fromText = query.from || `${fromDefault.year}-${fromDefault.month}-${fromDefault.day}`;
    const from = zonedStart(fromText, timeZone);
    const toStart = zonedStart(toText, timeZone);
    if (!from || !toStart) {
        throw new ApiError(422, 'VALIDATION_ERROR', 'Date range is invalid.');
    }
    const to = addDays(toStart, 1);
    if (from >= to) {
        throw new ApiError(422, 'VALIDATION_ERROR', 'Date range is invalid.');
    }
    if ((to - from) / (24 * 60 * 60 * 1000) > MAX_RANGE_DAYS) {
        throw new ApiError(422, 'VALIDATION_ERROR', 'Date range is too long.');
    }
    return { from, to, fromText, toText, timeZone };
}

function matchFilter(query, range, { includeCountry = true } = {}) {
    const filter = { visitedAt: { $gte: range.from, $lt: range.to } };
    if (includeCountry && query.country) {
        const code = String(query.country).toUpperCase() === 'UNKNOWN' ? 'ZZ' : normalizeCountryCode(query.country);
        if (!code && String(query.country).toUpperCase() !== 'UNKNOWN' && String(query.country).toUpperCase() !== 'ZZ') {
            throw new ApiError(422, 'VALIDATION_ERROR', 'Country is invalid.');
        }
        if (!code) {
            Object.assign(filter, unresolvedCountryClause());
        } else {
            filter.countryCode = code;
        }
    }
    if (query.path) {
        const path = normalizePagePath(query.path);
        if (!path) throw new ApiError(422, 'VALIDATION_ERROR', 'Path is invalid.');
        filter.pagePath = path;
    }
    return filter;
}

function createAnalyticsService(config) {
    return {
        async track(req) {
            if (config.analyticsEnabled === false) return { recorded: false };
            const userAgent = req.headers['user-agent'];
            if (isBotUserAgent(userAgent)) return { recorded: false };
            const pagePath = normalizePagePath(req.body?.path);
            const visitorId = req.body?.visitorId;
            if (!pagePath || !validVisitorId(visitorId)) {
                throw new ApiError(422, 'VALIDATION_ERROR', 'Page view is invalid.');
            }
            const visitorHash = hashVisitorId(visitorId, config.analyticsVisitorSecret || config.jwtSecret);
            const recent = await PageView.findOne({
                visitorHash,
                pagePath,
                visitedAt: { $gte: new Date(Date.now() - DEDUPE_MS) },
            }).select('_id').lean();
            if (recent) return { recorded: false };
            let countryCode = null;
            try {
                countryCode = await resolveCountry(req, config);
            } catch {
                countryCode = null;
            }
            await PageView.create({
                countryCode: countryCode || null,
                pagePath,
                visitorHash,
                visitedAt: new Date(),
                deviceType: deviceTypeFromUserAgent(userAgent),
            });
            return { recorded: true };
        },

        async overview(query) {
            const range = parseRange(query, config);
            const filter = matchFilter(query, range);
            const todayParts = zonedParts(new Date(), range.timeZone);
            const todayStart = zonedStart(`${todayParts.year}-${todayParts.month}-${todayParts.day}`, range.timeZone);
            const todayFilter = {
                ...filter,
                visitedAt: { $gte: todayStart, $lt: addDays(todayStart, 1) },
            };
            const [pageViews, visitors, countries, viewsToday] = await Promise.all([
                PageView.countDocuments(filter),
                PageView.distinct('visitorHash', filter),
                PageView.distinct('countryCode', filter),
                PageView.countDocuments(todayFilter),
            ]);
            return {
                pageViews,
                uniqueVisitors: visitors.length,
                countries: new Set(countries.map((code) => displayCountryCode(code))).size,
                viewsToday,
                from: range.fromText,
                to: range.toText,
            };
        },

        async countries(query) {
            const range = parseRange(query, config);
            const filter = matchFilter(query, range);
            const sortKey = query.sort === 'visitors' ? 'visitors' : 'pageViews';
            const direction = query.order === 'asc' ? 1 : -1;
            const { page, limit, skip } = parsePagination(query, 20, 100);
            const grouped = await PageView.aggregate([
                { $match: filter },
                {
                    $group: {
                        _id: '$countryCode',
                        pageViews: { $sum: 1 },
                        visitors: { $addToSet: '$visitorHash' },
                    },
                },
                {
                    $project: {
                        _id: 0,
                        countryCode: '$_id',
                        pageViews: 1,
                        visitors: 1,
                    },
                },
            ]);
            const merged = new Map();
            for (const row of grouped) {
                const countryCode = displayCountryCode(row.countryCode);
                const current = merged.get(countryCode) || { countryCode, pageViews: 0, visitors: new Set() };
                current.pageViews += row.pageViews;
                for (const visitor of row.visitors || []) current.visitors.add(visitor);
                merged.set(countryCode, current);
            }
            const totalPageViews = [...merged.values()].reduce((sum, row) => sum + row.pageViews, 0);
            const totalVisitors = await PageView.distinct('visitorHash', filter);
            const rows = [...merged.values()]
                .map((row) => ({
                    countryCode: row.countryCode,
                    countryName: countryName(row.countryCode),
                    visitors: row.visitors.size,
                    pageViews: row.pageViews,
                    percentage: totalPageViews ? Math.round((row.pageViews / totalPageViews) * 1000) / 10 : 0,
                }))
                .sort((left, right) => {
                    const delta = direction === 1
                        ? left[sortKey] - right[sortKey]
                        : right[sortKey] - left[sortKey];
                    return delta || left.countryCode.localeCompare(right.countryCode);
                });
            return {
                items: rows.slice(skip, skip + limit),
                totals: {
                    visitors: totalVisitors.length,
                    pageViews: totalPageViews,
                    percentage: totalPageViews ? 100 : 0,
                },
                meta: pageMeta(page, limit, rows.length),
            };
        },

        async timeline(query) {
            const range = parseRange(query, config);
            const filter = matchFilter(query, range);
            const spanDays = (range.to - range.from) / (24 * 60 * 60 * 1000);
            const interval = query.interval === 'month' || (query.interval !== 'day' && spanDays > 90) ? 'month' : 'day';
            const format = interval === 'month' ? '%Y-%m' : '%Y-%m-%d';
            const rows = await PageView.aggregate([
                { $match: filter },
                {
                    $group: {
                        _id: { $dateToString: { format, date: '$visitedAt', timezone: range.timeZone } },
                        pageViews: { $sum: 1 },
                        visitors: { $addToSet: '$visitorHash' },
                    },
                },
                { $sort: { _id: 1 } },
                {
                    $project: {
                        _id: 0,
                        period: '$_id',
                        pageViews: 1,
                        uniqueVisitors: { $size: '$visitors' },
                    },
                },
            ]);
            return { interval, items: rows };
        },

        async topPages(query) {
            const range = parseRange(query, config);
            const filter = matchFilter(query, range);
            const limit = Math.min(Math.max(Number.parseInt(query.limit, 10) || 20, 1), 50);
            const items = await PageView.aggregate([
                { $match: filter },
                {
                    $group: {
                        _id: '$pagePath',
                        pageViews: { $sum: 1 },
                        visitors: { $addToSet: '$visitorHash' },
                    },
                },
                { $sort: { pageViews: -1, _id: 1 } },
                { $limit: limit },
                {
                    $project: {
                        _id: 0,
                        path: '$_id',
                        pageViews: 1,
                        visitors: { $size: '$visitors' },
                    },
                },
            ]);
            return { items };
        },

        async countryOptions(query) {
            const range = parseRange(query, config);
            const filter = matchFilter(query, range, { includeCountry: false });
            const codes = await PageView.distinct('countryCode', filter);
            const unique = [...new Set(codes.map((code) => displayCountryCode(code)))];
            return {
                items: unique
                    .map((code) => ({ countryCode: code, countryName: countryName(code) }))
                    .sort((a, b) => a.countryName.localeCompare(b.countryName)),
            };
        },
    };
}

module.exports = { createAnalyticsService };
