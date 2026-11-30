// Profiles inside an account (like Netflix): list, create, rename and delete.
import express from 'express';
import { config } from '../config.js';
import { messages } from '../messages.js';
import { parseText } from '../validation.js';

export class ProfileRoutes {
  constructor(db, auth, usage, profileGuard) {
    this.db = db;
    this.usage = usage;

    // Unexpected errors are passed to next(), and the error handler in app.js answers with a 500.
    this.router = express.Router();
    this.router.get('/', auth.requireAuth, (req, res, next) => this.list(req, res).catch(next));
    this.router.post('/', auth.requireAuth, (req, res, next) => this.create(req, res).catch(next));
    this.router.patch('/:profileId', auth.requireAuth, profileGuard.loadOwnProfile,
      (req, res, next) => this.rename(req, res).catch(next));
    this.router.delete('/:profileId', auth.requireAuth, profileGuard.loadOwnProfile,
      (req, res, next) => this.remove(req, res).catch(next));
  }

  // Returns the cleaned name, or null if it is not 1 to 30 characters of text.
  static parseName(value) {
    return parseText(value, { min: 1, max: config.maxProfileNameLength });
  }

  async list(req, res) {
    await this.usage.track(req, res);
    res.status(200).json(await this.db.listProfiles(req.user.id));
  }

  async create(req, res) {
    const name = ProfileRoutes.parseName(req.body.name);
    if (name === null) {
      return res.status(400).json({ error: messages.profileNameInvalid });
    }
    await this.usage.track(req, res);

    if ((await this.db.countProfiles(req.user.id)) >= config.maxProfilesPerAccount) {
      return res.status(409).json({ error: messages.profileLimitReached });
    }

    // The account comes from the verified login, never from the request body.
    const profile = await this.db.createProfile(req.user.id, name);
    if (!profile) {
      return res.status(409).json({ error: messages.profileNameTaken });
    }
    res.status(201).json(profile);
  }

  // Only the name can be changed. Any other field in the body (like user_id) is ignored.
  async rename(req, res) {
    const name = ProfileRoutes.parseName(req.body.name);
    if (name === null) {
      return res.status(400).json({ error: messages.profileNameInvalid });
    }
    await this.usage.track(req, res);

    const profile = await this.db.renameProfile(req.profile.id, name);
    if (!profile) {
      return res.status(409).json({ error: messages.profileNameTaken });
    }
    res.status(200).json(profile);
  }

  // Deleting a profile also deletes its watchlist.
  async remove(req, res) {
    await this.usage.track(req, res);
    await this.db.deleteProfile(req.profile.id);
    res.status(204).end();
  }
}
