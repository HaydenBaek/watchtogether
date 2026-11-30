// Talks to PostgreSQL. Every SQL query in the app lives in this class.
// All queries use parameters ($1, $2...), which prevents SQL injection.
import pg from 'pg';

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

  // Returns { email, role } for one account, or undefined if the account is gone.
  // (Not called "profile": that word is used for the viewers inside an account.)
  async getAccount(userId) {
    const result = await this.pool.query(
      'SELECT email, role FROM users WHERE id = $1',
      [userId]
    );
    return result.rows[0];
  }

  // Every user with their API call count.
  // password_hash is NOT selected, so it can never leak.
  async listUsersWithUsage() {
    const result = await this.pool.query(
      `SELECT u.id, u.email, u.role, u.created_at, COUNT(a.id)::int AS api_calls
       FROM users u LEFT JOIN api_usage a ON a.user_id = u.id
       GROUP BY u.id
       ORDER BY u.id`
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

  // Runs the contents of sql/schema.sql.
  async runSchema(sql) {
    await this.pool.query(sql);
  }

  // Closes every connection (used on shutdown and at the end of scripts).
  async close() {
    await this.pool.end();
  }
}
