// Remembers which profile is being watched. This is only a convenience for the UI:
// the server checks that the profile belongs to the logged-in account on every request.
const KEY = 'activeProfile';

export class ProfileSession {
  static set(profile) {
    sessionStorage.setItem(KEY, JSON.stringify({ id: profile.id, name: profile.name }));
  }

  // Returns { id, name }, or null if no profile was chosen.
  static get() {
    try {
      return JSON.parse(sessionStorage.getItem(KEY));
    } catch (err) {
      return null;
    }
  }

  static clear() {
    sessionStorage.removeItem(KEY);
  }
}
