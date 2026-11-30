// Everything about logins: password hashing, the JWT login cookie, and the two route guards.
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { messages } from '../messages.js';

const COOKIE_NAME = 'token';

// The only signing algorithm we use. Verifying with this list stops "alg: none" and similar tricks.
const JWT_ALGORITHM = 'HS256';

export class Auth {
  // db is only needed for requireAuth (it checks the account still exists). Scripts that just
  // hash passwords, like the seed script, can leave it out.
  constructor(config, db) {
    this.db = db;
    this.jwtSecret = config.jwtSecret;
    this.sessionSeconds = config.sessionSeconds;
    this.bcryptRounds = config.bcryptRounds;

    // Cookie settings: strict cross-site settings in production, relaxed locally.
    this.cookieOptions = {
      httpOnly: true,
      secure: config.isProduction,
      sameSite: config.isProduction ? 'none' : 'lax',
    };
  }

  hashPassword(password) {
    return bcrypt.hash(password, this.bcryptRounds);
  }

  checkPassword(password, passwordHash) {
    return bcrypt.compare(password, passwordHash);
  }

  // Signs { id } into a JWT and stores it in an httpOnly cookie. The role is not put in the token:
  // requireAuth reads it from the database, so a role change applies at once.
  logIn(res, user) {
    const token = jwt.sign({ id: user.id }, this.jwtSecret, {
      algorithm: JWT_ALGORITHM,
      expiresIn: this.sessionSeconds,
    });
    res.cookie(COOKIE_NAME, token, { ...this.cookieOptions, maxAge: this.sessionSeconds * 1000 });
  }

  // clearCookie needs the same options the cookie was set with (maxAge left out), or the browser ignores it.
  logOut(res) {
    res.clearCookie(COOKIE_NAME, this.cookieOptions);
  }

  // The guards below are arrow functions so `this` still works when Express calls them.

  // Blocks the request unless the user has a valid, unexpired login cookie for an account that still exists.
  requireAuth = async (req, res, next) => {
    const token = req.cookies[COOKIE_NAME];
    if (!token) {
      return res.status(401).json({ error: messages.notLoggedIn });
    }

    let payload;
    try {
      payload = jwt.verify(token, this.jwtSecret, { algorithms: [JWT_ALGORITHM] });
    } catch (err) {
      return res.status(401).json({ error: messages.sessionExpired });
    }

    try {
      // The role comes from the database, not the token, so deleting an account or changing its
      // role takes effect immediately instead of when the token expires.
      const user = await this.db.findUserById(payload.id);
      if (!user) {
        return res.status(401).json({ error: messages.sessionExpired });
      }
      // Saves { id, role } on the request for later steps to use.
      req.user = user;
      next();
    } catch (err) {
      next(err);
    }
  };

  // Use AFTER requireAuth. Blocks the request unless the user is an admin.
  requireAdmin = (req, res, next) => {
    if (req.user.role !== 'admin') {
      return res.status(403).json({ error: messages.notAdmin });
    }
    next();
  };
}
