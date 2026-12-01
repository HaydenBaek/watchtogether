// Admin-only routes: the data behind the two dashboard tables.
// Requests from non-admins stop at requireAdmin (403) before they are counted or served.
import express from 'express';

export class AdminRoutes {
  constructor(db, auth, usage, classifier) {
    this.db = db;
    this.usage = usage;
    this.classifier = classifier;

    // Unexpected errors are passed to next(), and the error handler in app.js answers with a 500.
    this.router = express.Router();
    this.router.get('/users', auth.requireAuth, auth.requireAdmin,
      (req, res, next) => this.listUsers(req, res).catch(next));
    this.router.get('/stats', auth.requireAuth, auth.requireAdmin,
      (req, res, next) => this.endpointStats(req, res).catch(next));
    this.router.get('/model', auth.requireAuth, auth.requireAdmin,
      (req, res, next) => this.modelFile(req, res).catch(next));
  }

  // Table B: every account with its profile count and total requests (never a password hash).
  async listUsers(req, res) {
    await this.usage.track(req, res);
    res.status(200).json(await this.db.listUsersWithUsage());
  }

  // Table A: requests served per endpoint, counted from the api_usage table.
  async endpointStats(req, res) {
    await this.usage.track(req, res);
    res.status(200).json(await this.db.getEndpointStats());
  }

  // Proof that the AI model is a file on this server: its path, size and whether it exists.
  // Admin-only, and it reads file information only (never the file's contents).
  async modelFile(req, res) {
    await this.usage.track(req, res);
    res.status(200).json(await this.classifier.describeFile());
  }
}
