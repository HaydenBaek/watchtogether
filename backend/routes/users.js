// Info about the logged-in account, including its API consumption.
import express from 'express';
import { messages } from '../messages.js';

export class UserRoutes {
  constructor(db, auth, usage) {
    this.db = db;
    this.usage = usage;

    // Unexpected errors are passed to next(), and the error handler in app.js answers with a 500.
    this.router = express.Router();
    this.router.get('/me', auth.requireAuth, (req, res, next) => this.getMe(req, res).catch(next));
  }

  async getMe(req, res) {
    // Counts this call and sets the free-call headers.
    const usage = await this.usage.track(req, res);

    const account = await this.db.getAccount(req.user.id);
    if (!account) {
      return res.status(404).json({ error: messages.userNotFound });
    }
    res.status(200).json({
      ...account,
      apiCalls: usage.used,
      freeCallLimit: usage.limit,
      freeCallsExhausted: usage.exhausted,
    });
  }
}
