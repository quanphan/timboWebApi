function createSitemapController(sitemapService, config) {
    return {
        async getSitemap(req, res, next) {
            try {
                const origin = config.frontendBaseUrl || 'https://phanquanguitars.com';
                const xml = await sitemapService.buildXml(origin);
                res.set('Content-Type', 'application/xml; charset=utf-8');
                res.set('Cache-Control', 'public, max-age=600');
                res.status(200).send(xml);
            } catch (error) {
                next(error);
            }
        },
    };
}

module.exports = { createSitemapController };
