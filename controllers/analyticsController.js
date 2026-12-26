const { asyncHandler } = require('../middleware/errorHandler');
const { sendData } = require('../utils/http');

function createAnalyticsController(service) {
    return {
        track: asyncHandler(async (req, res) => {
            await service.track(req);
            res.status(204).end();
        }),
        overview: asyncHandler(async (req, res) => {
            sendData(res, await service.overview(req.query));
        }),
        countries: asyncHandler(async (req, res) => {
            const result = await service.countries(req.query);
            sendData(res, { items: result.items, totals: result.totals }, 200, result.meta);
        }),
        timeline: asyncHandler(async (req, res) => {
            sendData(res, await service.timeline(req.query));
        }),
        topPages: asyncHandler(async (req, res) => {
            sendData(res, await service.topPages(req.query));
        }),
        countryOptions: asyncHandler(async (req, res) => {
            sendData(res, await service.countryOptions(req.query));
        }),
    };
}

module.exports = { createAnalyticsController };
