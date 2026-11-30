// Route guard for paths with a :profileId. Use AFTER auth.requireAuth.
// Only lets the request through if the profile belongs to the logged-in account. Someone else's
// profile gets the same 404 as one that does not exist, so the API never reveals which ids are taken.
import { messages } from '../messages.js';
import { parseId } from '../validation.js';

export class ProfileGuard {
  constructor(db) {
    this.db = db;
  }

  // An arrow function so `this` still works when Express calls it. Saves the profile on req.profile.
  loadOwnProfile = async (req, res, next) => {
    try {
      const profileId = parseId(req.params.profileId);
      if (profileId === null) {
        return res.status(400).json({ error: messages.invalidId });
      }

      const profile = await this.db.findOwnedProfile(profileId, req.user.id);
      if (!profile) {
        return res.status(404).json({ error: messages.profileNotFound });
      }

      req.profile = profile;
      next();
    } catch (err) {
      next(err);
    }
  };
}
