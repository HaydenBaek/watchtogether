// Counts API calls per account and tells the client how many free calls are used.
// The server, not the browser, decides the count: every call is a row in the api_usage table.
// A request is counted once it has passed login and input checks, and it is never blocked
// afterwards: when the free calls run out the service just keeps working and the response says so.

export class UsageTracker {
  constructor(db, freeCallLimit) {
    this.db = db;
    this.freeCallLimit = freeCallLimit;
  }

  // Call this from a route handler (after validating the request). Records the call, then sets the
  // X-Api-Calls-Used, X-Free-Calls-Limit and X-Free-Calls-Exhausted headers on the response.
  // Returns { used, limit, exhausted } so the handler can also put the numbers in its JSON.
  async track(req, res) {
    await this.db.logApiCall(req.user.id, req.method, UsageTracker.routePattern(req));
    const used = await this.db.countApiCalls(req.user.id);
    const usage = { used, limit: this.freeCallLimit, exhausted: used >= this.freeCallLimit };

    // The browser can read these because app.js lists them in CORS exposedHeaders.
    res.set('X-Api-Calls-Used', String(used));
    res.set('X-Free-Calls-Limit', String(usage.limit));
    res.set('X-Free-Calls-Exhausted', String(usage.exhausted));
    return usage;
  }

  // "/api/v1/profiles" + "/:profileId/watchlist" -> "/api/v1/profiles/:profileId/watchlist".
  // The route pattern (not the real URL) keeps /watchlist/5 and /watchlist/9 as one endpoint.
  static routePattern(req) {
    return (req.baseUrl + req.route.path).replace(/\/+$/, '');
  }
}
