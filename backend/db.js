// Talks to PostgreSQL. Every SQL query in the app lives in this class.
// All queries use parameters ($1, $2...), which prevents SQL injection.
import pg from 'pg';

// Columns returned for a watchlist item (snake_case in the table, camelCase in the JSON).
const WATCHLIST_COLUMNS =
  'id, tmdb_id AS "tmdbId", title, year, poster, status, rating, notes, created_at AS "createdAt"';
// The only columns a client may change on an existing item.
const EDITABLE_WATCHLIST_COLUMNS = ['status', 'rating', 'notes'];

// Columns returned for a profile.
const PROFILE_COLUMNS = 'id, name, likes, avoid, created_at AS "createdAt"';
// The only columns a client may change on an existing profile.
const EDITABLE_PROFILE_COLUMNS = ['name', 'likes', 'avoid'];

export class Database {
  constructor(connectionString) {
    // One shared connection pool. A few connections are plenty for this app,
    // and each open connection costs memory on both the server and the database.
    this.pool = new pg.Pool({ connectionString, max: 5 });

    // Without this, a dropped idle connection (e.g. the database restarts) would crash the server.
    this.pool.on('error', (err) => console.error('Database connection error:', err.message));
  }

  // Returns true if the user was created, false if the email is already taken.
  async createUser(email, passwordHash, role) {
    const result = await this.pool.query(
      'INSERT INTO users (email, password_hash, role) VALUES ($1, $2, $3) ON CONFLICT (email) DO NOTHING',
      [email, passwordHash, role]
    );
    return result.rowCount === 1;
  }

  // Returns { id, password_hash, role }, or undefined if there is no such user.
  async findUserByEmail(email) {
    const result = await this.pool.query(
      'SELECT id, password_hash, role FROM users WHERE email = $1',
      [email]
    );
    return result.rows[0];
  }

  // Returns { id, role } for a logged-in account, or undefined if it no longer exists.
  async findUserById(userId) {
    const result = await this.pool.query('SELECT id, role FROM users WHERE id = $1', [userId]);
    return result.rows[0];
  }

  // Returns { email, role } for one account, or undefined if the account is gone.
  // (Not called "profile": that word is used for the viewers inside an account.)
  async getAccount(userId) {
    const result = await this.pool.query(
      'SELECT email, role FROM users WHERE id = $1',
      [userId]
    );
    return result.rows[0];
  }

  // Every account with its number of profiles and total API requests (admin Table B).
  // password_hash is NOT selected, so it can never leak. Subqueries (not joins) keep the
  // profile count and the request count from multiplying each other.
  async listUsersWithUsage() {
    const result = await this.pool.query(
      `SELECT u.id, u.email, u.role, u.created_at AS "createdAt",
              (SELECT COUNT(*)::int FROM profiles p WHERE p.user_id = u.id) AS "profileCount",
              (SELECT COUNT(*)::int FROM api_usage a WHERE a.user_id = u.id) AS "totalRequests"
       FROM users u
       ORDER BY u.id`
    );
    return result.rows;
  }

  // Every endpoint (method + route pattern) with how many requests it has served (admin Table A).
  async getEndpointStats() {
    const result = await this.pool.query(
      `SELECT method, endpoint, COUNT(*)::int AS "totalRequests"
       FROM api_usage
       GROUP BY method, endpoint
       ORDER BY "totalRequests" DESC, endpoint, method`
    );
    return result.rows;
  }

  // Saves one row per counted API call (shown as "API calls" on the pages and in the admin tables).
  async logApiCall(userId, method, endpoint) {
    await this.pool.query(
      'INSERT INTO api_usage (user_id, method, endpoint) VALUES ($1, $2, $3)',
      [userId, method, endpoint]
    );
  }

  // How many counted API calls this account has made so far.
  async countApiCalls(userId) {
    const result = await this.pool.query(
      'SELECT COUNT(*)::int AS total FROM api_usage WHERE user_id = $1',
      [userId]
    );
    return result.rows[0].total;
  }

  // ----- Profiles: the viewers inside an account (like Netflix) -----

  // The account's profiles, oldest first.
  async listProfiles(userId) {
    const result = await this.pool.query(
      `SELECT ${PROFILE_COLUMNS} FROM profiles WHERE user_id = $1 ORDER BY id`,
      [userId]
    );
    return result.rows;
  }

  async countProfiles(userId) {
    const result = await this.pool.query(
      'SELECT COUNT(*)::int AS total FROM profiles WHERE user_id = $1',
      [userId]
    );
    return result.rows[0].total;
  }

  // Returns the new profile, or null if this account already has a profile with that name
  // (names are unique per account, ignoring upper/lower case).
  async createProfile(userId, name) {
    try {
      const result = await this.pool.query(
        `INSERT INTO profiles (user_id, name) VALUES ($1, $2) RETURNING ${PROFILE_COLUMNS}`,
        [userId, name]
      );
      return result.rows[0];
    } catch (err) {
      return Database.nullIfDuplicate(err);
    }
  }

  // Returns { id, name } only if the profile belongs to this account, otherwise undefined.
  // Someone else's profile and a missing profile look the same, on purpose.
  async findOwnedProfile(profileId, userId) {
    const result = await this.pool.query(
      'SELECT id, name FROM profiles WHERE id = $1 AND user_id = $2',
      [profileId, userId]
    );
    return result.rows[0];
  }

  // The profiles with these ids that belong to this account (others are simply left out).
  // Used by movie night, which reads each viewer's likes and avoid text.
  async findOwnedProfiles(profileIds, userId) {
    const result = await this.pool.query(
      `SELECT ${PROFILE_COLUMNS} FROM profiles WHERE id = ANY($1::int[]) AND user_id = $2 ORDER BY id`,
      [profileIds, userId]
    );
    return result.rows;
  }

  // changes can hold name, likes and avoid. Anything else is dropped here as a second line of
  // defence, so the column names put into the SQL never come from the client.
  // Returns the updated profile, or null if another profile in the account already has that name.
  async updateProfile(profileId, changes) {
    const columns = Object.keys(changes).filter((column) => EDITABLE_PROFILE_COLUMNS.includes(column));
    const assignments = columns.map((column, index) => `${column} = $${index + 1}`).join(', ');
    try {
      const result = await this.pool.query(
        `UPDATE profiles SET ${assignments} WHERE id = $${columns.length + 1} RETURNING ${PROFILE_COLUMNS}`,
        [...columns.map((column) => changes[column]), profileId]
      );
      return result.rows[0];
    } catch (err) {
      return Database.nullIfDuplicate(err);
    }
  }

  // Also removes the profile's watchlist (ON DELETE CASCADE in the schema).
  async deleteProfile(profileId) {
    await this.pool.query('DELETE FROM profiles WHERE id = $1', [profileId]);
  }

  // ----- Watchlist: the movies a profile has saved -----

  // A profile's saved movies, newest first. status ('to_watch' or 'watched') is optional.
  async listWatchlist(profileId, status) {
    const result = await this.pool.query(
      `SELECT ${WATCHLIST_COLUMNS} FROM watchlist_items
       WHERE profile_id = $1 AND ($2::text IS NULL OR status = $2)
       ORDER BY created_at DESC, id DESC`,
      [profileId, status ?? null]
    );
    return result.rows;
  }

  // item is { tmdbId, title, year, poster, status, rating, notes }, already checked by the route.
  // Returns the saved item, or null if this profile already has that movie.
  async addWatchlistItem(profileId, item) {
    try {
      const result = await this.pool.query(
        `INSERT INTO watchlist_items (profile_id, tmdb_id, title, year, poster, status, rating, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING ${WATCHLIST_COLUMNS}`,
        [profileId, item.tmdbId, item.title, item.year, item.poster, item.status, item.rating, item.notes]
      );
      return result.rows[0];
    } catch (err) {
      return Database.nullIfDuplicate(err);
    }
  }

  // changes can only hold status, rating and notes: anything else is dropped here as a second line
  // of defence, so the column names put into the SQL below never come from the client.
  // Returns the updated item, or undefined if this profile has no such item.
  async updateWatchlistItem(profileId, itemId, changes) {
    const columns = Object.keys(changes).filter((column) => EDITABLE_WATCHLIST_COLUMNS.includes(column));
    const assignments = columns.map((column, index) => `${column} = $${index + 1}`).join(', ');
    const result = await this.pool.query(
      `UPDATE watchlist_items SET ${assignments}
       WHERE id = $${columns.length + 1} AND profile_id = $${columns.length + 2}
       RETURNING ${WATCHLIST_COLUMNS}`,
      [...columns.map((column) => changes[column]), itemId, profileId]
    );
    return result.rows[0];
  }

  // Returns true if an item was removed. profile_id in the query means a profile can only
  // remove its own items.
  async removeWatchlistItem(profileId, itemId) {
    const result = await this.pool.query(
      'DELETE FROM watchlist_items WHERE id = $1 AND profile_id = $2',
      [itemId, profileId]
    );
    return result.rowCount === 1;
  }

  // 23505 is PostgreSQL's "unique value already exists" error: that means null here.
  // Anything else is a real failure and is thrown again.
  static nullIfDuplicate(err) {
    if (err.code === '23505') {
      return null;
    }
    throw err;
  }

  // Runs the contents of sql/schema.sql.
  async runSchema(sql) {
    await this.pool.query(sql);
  }

  // Closes every connection (used on shutdown and at the end of scripts).
  async close() {
    await this.pool.end();
  }
}
