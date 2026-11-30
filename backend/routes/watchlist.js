// The movies a profile has saved: list, add, update and remove.
// Every route checks that the profile belongs to the logged-in account (ProfileGuard).
import express from 'express';
import { config } from '../config.js';
import { messages } from '../messages.js';
import { parseId, parseText } from '../validation.js';

const STATUSES = ['to_watch', 'watched'];
const POSTER_PREFIX = 'https://image.tmdb.org/t/p/';
const MAX_POSTER_LENGTH = 300;

export class WatchlistRoutes {
  // Each checker returns { value } when the input is fine, or { error } with a message to send back.
  // Missing (undefined) and null values are handled by readFields, so they are not checked here.
  static fieldCheckers = {
    status: (value) =>
      STATUSES.includes(value) ? { value } : { error: messages.itemStatusInvalid },
    rating: (value) =>
      Number.isInteger(value) && value >= 1 && value <= 5 ? { value } : { error: messages.itemRatingInvalid },
    notes: (value) =>
      typeof value === 'string' && value.length <= config.maxNotesLength
        ? { value }
        : { error: messages.itemNotesInvalid },
    // Only TMDB image URLs are accepted, so a client cannot make other users' browsers load any address.
    poster: (value) =>
      typeof value === 'string' && value.startsWith(POSTER_PREFIX) && value.length <= MAX_POSTER_LENGTH
        ? { value }
        : { error: messages.itemPosterInvalid },
  };

  constructor(db, auth, usage, profileGuard) {
    this.db = db;
    this.usage = usage;

    // Unexpected errors are passed to next(), and the error handler in app.js answers with a 500.
    const guards = [auth.requireAuth, profileGuard.loadOwnProfile];
    this.router = express.Router();
    this.router.get('/:profileId/watchlist', ...guards, (req, res, next) => this.list(req, res).catch(next));
    this.router.post('/:profileId/watchlist', ...guards, (req, res, next) => this.add(req, res).catch(next));
    this.router.patch('/:profileId/watchlist/:itemId', ...guards, (req, res, next) => this.update(req, res).catch(next));
    this.router.delete('/:profileId/watchlist/:itemId', ...guards, (req, res, next) => this.remove(req, res).catch(next));
  }

  // Picks only the allowed fields from the body and checks them. The body is never copied into
  // the database as a whole, so a client cannot set id, profile_id, created_at or anything else
  // (mass assignment). Returns { values } or { error }.
  static readFields(body, allowedFields) {
    const values = {};
    for (const field of allowedFields) {
      if (body[field] === undefined) {
        continue;
      }
      // rating may be null to clear it, and poster may be null for "no poster".
      if (body[field] === null && (field === 'rating' || field === 'poster')) {
        values[field] = null;
        continue;
      }
      const checked = WatchlistRoutes.fieldCheckers[field](body[field]);
      if (checked.error) {
        return { error: checked.error };
      }
      values[field] = checked.value;
    }
    return { values };
  }

  async list(req, res) {
    const { status } = req.query;
    if (status !== undefined && !STATUSES.includes(status)) {
      return res.status(400).json({ error: messages.itemStatusInvalid });
    }
    await this.usage.track(req, res);
    res.status(200).json(await this.db.listWatchlist(req.profile.id, status));
  }

  async add(req, res) {
    const tmdbId = parseId(req.body.tmdbId);
    const title = parseText(req.body.title, { min: 1, max: config.maxTitleLength });
    if (tmdbId === null || title === null) {
      return res.status(400).json({ error: messages.itemInvalid });
    }
    const year = typeof req.body.year === 'string' && /^\d{4}$/.test(req.body.year) ? req.body.year : '';

    const { values, error } = WatchlistRoutes.readFields(req.body, ['poster', 'status', 'rating', 'notes']);
    if (error) {
      return res.status(400).json({ error });
    }
    await this.usage.track(req, res);

    const item = await this.db.addWatchlistItem(req.profile.id, {
      tmdbId,
      title,
      year,
      poster: values.poster ?? null,
      status: values.status ?? 'to_watch',
      rating: values.rating ?? null,
      notes: values.notes ?? '',
    });
    if (!item) {
      return res.status(409).json({ error: messages.itemExists });
    }
    res.status(201).json(item);
  }

  // Only status, rating and notes can change. The movie itself (tmdbId, title) cannot.
  async update(req, res) {
    const itemId = parseId(req.params.itemId);
    if (itemId === null) {
      return res.status(400).json({ error: messages.invalidId });
    }

    const { values, error } = WatchlistRoutes.readFields(req.body, ['status', 'rating', 'notes']);
    if (error) {
      return res.status(400).json({ error });
    }
    if (Object.keys(values).length === 0) {
      return res.status(400).json({ error: messages.nothingToUpdate });
    }
    await this.usage.track(req, res);

    const item = await this.db.updateWatchlistItem(req.profile.id, itemId, values);
    if (!item) {
      return res.status(404).json({ error: messages.itemNotFound });
    }
    res.status(200).json(item);
  }

  async remove(req, res) {
    const itemId = parseId(req.params.itemId);
    if (itemId === null) {
      return res.status(400).json({ error: messages.invalidId });
    }
    await this.usage.track(req, res);

    if (!(await this.db.removeWatchlistItem(req.profile.id, itemId))) {
      return res.status(404).json({ error: messages.itemNotFound });
    }
    res.status(204).end();
  }
}
