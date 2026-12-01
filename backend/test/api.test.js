// Endpoint tests: runs the real App and Auth over HTTP, with small fakes for
// the database, the AI model and TMDB. No .env, Postgres, model files or TMDB token needed.
// Run with: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { App } from '../app.js';
import jwt from 'jsonwebtoken';
import { Auth } from '../middleware/auth.js';
import { config } from '../config.js';
import { messages } from '../messages.js';

// Stands in for Database: same methods, but keeps everything in arrays.
class FakeDatabase {
  users = [];
  calls = [];
  profiles = [];
  nextProfileId = 1;
  items = [];
  nextItemId = 1;
  failNextQuery = false; // lets a test simulate the database going down

  #check() {
    if (this.failNextQuery) {
      this.failNextQuery = false;
      throw new Error('database is down');
    }
  }

  async createUser(email, passwordHash, role) {
    this.#check();
    if (this.users.some((user) => user.email === email)) {
      return false;
    }
    this.users.push({ id: this.users.length + 1, email, password_hash: passwordHash, role, created_at: new Date() });
    return true;
  }

  async findUserByEmail(email) {
    this.#check();
    return this.users.find((user) => user.email === email);
  }

  async findUserById(userId) {
    this.#check();
    const user = this.users.find((u) => u.id === userId);
    return user && { id: user.id, role: user.role };
  }

  async getAccount(userId) {
    this.#check();
    const user = this.users.find((u) => u.id === userId);
    if (!user) return undefined;
    return { email: user.email, role: user.role };
  }

  async listUsersWithUsage() {
    this.#check();
    return this.users.map((u) => ({
      id: u.id, email: u.email, role: u.role, createdAt: u.created_at,
      profileCount: this.profiles.filter((p) => p.user_id === u.id).length,
      totalRequests: this.#countCalls(u.id),
    }));
  }

  async getEndpointStats() {
    this.#check();
    const totals = new Map();
    for (const { method, endpoint } of this.calls) {
      totals.set(`${method} ${endpoint}`, (totals.get(`${method} ${endpoint}`) ?? 0) + 1);
    }
    return [...totals].map(([key, totalRequests]) => {
      const [method, endpoint] = key.split(' ');
      return { method, endpoint, totalRequests };
    });
  }

  async logApiCall(userId, method, endpoint) {
    this.#check();
    this.calls.push({ userId, method, endpoint });
  }

  async countApiCalls(userId) {
    this.#check();
    return this.#countCalls(userId);
  }

  async listProfiles(userId) {
    this.#check();
    return this.profiles.filter((p) => p.user_id === userId).map((p) => this.#publicProfile(p));
  }

  #publicProfile({ id, name, likes, avoid, createdAt }) {
    return { id, name, likes, avoid, createdAt };
  }

  async findOwnedProfiles(profileIds, userId) {
    this.#check();
    return this.profiles.filter((p) => profileIds.includes(p.id) && p.user_id === userId).map((p) => this.#publicProfile(p));
  }

  async countProfiles(userId) {
    this.#check();
    return this.profiles.filter((p) => p.user_id === userId).length;
  }

  #nameTaken(userId, name, exceptId) {
    return this.profiles.some((p) => p.user_id === userId && p.id !== exceptId && p.name.toLowerCase() === name.toLowerCase());
  }

  async createProfile(userId, name) {
    this.#check();
    if (this.#nameTaken(userId, name)) return null;
    const profile = { id: this.nextProfileId++, user_id: userId, name, likes: '', avoid: '', createdAt: new Date() };
    this.profiles.push(profile);
    return this.#publicProfile(profile);
  }

  async findOwnedProfile(profileId, userId) {
    this.#check();
    const profile = this.profiles.find((p) => p.id === profileId && p.user_id === userId);
    return profile && { id: profile.id, name: profile.name };
  }

  async updateProfile(profileId, changes) {
    this.#check();
    const profile = this.profiles.find((p) => p.id === profileId);
    if (changes.name && this.#nameTaken(profile.user_id, changes.name, profileId)) return null;
    for (const column of ['name', 'likes', 'avoid']) {
      if (column in changes) profile[column] = changes[column];
    }
    return this.#publicProfile(profile);
  }

  async deleteProfile(profileId) {
    this.#check();
    this.profiles = this.profiles.filter((p) => p.id !== profileId);
    this.items = this.items.filter((i) => i.profileId !== profileId); // ON DELETE CASCADE
  }

  async listWatchlist(profileId, status) {
    this.#check();
    return this.items.filter((i) => i.profileId === profileId && (!status || i.status === status)).map((i) => ({ ...i }));
  }

  async addWatchlistItem(profileId, item) {
    this.#check();
    if (this.items.some((i) => i.profileId === profileId && i.tmdbId === item.tmdbId)) return null;
    const saved = { id: this.nextItemId++, profileId, ...item, createdAt: new Date() };
    this.items.push(saved);
    return { ...saved };
  }

  async updateWatchlistItem(profileId, itemId, changes) {
    this.#check();
    const item = this.items.find((i) => i.id === itemId && i.profileId === profileId);
    if (!item) return undefined;
    for (const column of ['status', 'rating', 'notes']) {
      if (column in changes) item[column] = changes[column];
    }
    return { ...item };
  }

  async removeWatchlistItem(profileId, itemId) {
    this.#check();
    const before = this.items.length;
    this.items = this.items.filter((i) => !(i.id === itemId && i.profileId === profileId));
    return this.items.length < before;
  }

  async close() {}

  #countCalls(userId) {
    return this.calls.filter((call) => call.userId === userId).length;
  }
}

// Stands in for GenreClassifier: picks genres from simple keywords.
class FakeClassifier {
  async describeFile() {
    return { model: 'fake-model', file: '/fake/model.onnx', downloadAllowed: false, exists: true, sizeMB: 1.5, modifiedAt: null };
  }

  async detectGenres(text, useTopFallback) {
    if (text.includes('break-model')) throw new Error('model crashed');
    const genres = [];
    if (text.includes('funny')) genres.push('comedy');
    if (text.includes('scary')) genres.push('horror');
    if (text.includes('cartoon')) genres.push('animation');
    if (text.includes('action')) genres.push('action');
    if (genres.length === 0 && useTopFallback) genres.push('drama');
    return genres;
  }
}

// Stands in for TmdbClient: remembers what it was asked and returns one movie.
class FakeTmdb {
  requests = [];
  fail = false;

  perGenre = false; // when true, returns one movie per requested genre (id = TMDB genre id)

  async getMovies(likedIds, avoidIds) {
    this.requests.push({ likedIds, avoidIds });
    if (this.fail) throw new Error('TMDB is down');
    if (this.perGenre) {
      return likedIds.map((id) => ({ id, title: `Movie for genre ${id}`, year: '2020', overview: '', poster: null }));
    }
    return [{ id: 1, title: 'Test Movie', year: '2020', overview: 'A movie.', poster: null }];
  }
}

const db = new FakeDatabase();
const tmdb = new FakeTmdb();
const authConfig = { jwtSecret: 'test-secret', sessionSeconds: 3600, bcryptRounds: 4, isProduction: false };
const auth = new Auth(authConfig, db);
let server;
let baseUrl;

before(async () => {
  const app = new App(db, auth, new FakeClassifier(), tmdb);
  // Port 0 = any free port.
  server = app.app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;

  // One admin account, created directly (there is no endpoint for it, same as the seed script).
  await db.createUser('admin@test.com', await auth.hashPassword('adminpass'), 'admin');
});

after(() => new Promise((resolve) => server.close(resolve)));

// Sends a request and returns { status, data, cookie }.
async function request(method, path, { body, cookie, rawBody } = {}) {
  const headers = {};
  if (body !== undefined || rawBody !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;

  const response = await fetch(baseUrl + path, {
    method,
    headers,
    body: rawBody ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });
  return {
    status: response.status,
    data: await response.json(),
    cookie: response.headers.get('set-cookie'),
    headers: response.headers,
  };
}

// Logs in and returns the "token=..." part of the cookie, ready to send back.
async function logIn(email, password) {
  const result = await request('POST', '/auth/login', { body: { email, password } });
  assert.equal(result.status, 200);
  return result.cookie.split(';')[0];
}

test('the API documentation is served at /doc/ and describes every endpoint', async () => {
  const origin = baseUrl.replace('/api/v1', '');
  const page = await fetch(`${origin}/doc/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);

  const { parse } = await import('yaml');
  const { readFile } = await import('node:fs/promises');
  const spec = parse(await readFile(new URL('../docs/openapi.yaml', import.meta.url), 'utf8'));
  const documented = Object.entries(spec.paths)
    .flatMap(([path, operations]) => Object.keys(operations).filter((m) => ['get', 'post', 'patch', 'delete'].includes(m)).map((m) => `${m.toUpperCase()} ${path}`));
  for (const endpoint of [
    'POST /auth/register', 'POST /auth/login', 'POST /auth/logout', 'GET /users/me',
    'GET /profiles', 'POST /profiles', 'PATCH /profiles/{profileId}', 'DELETE /profiles/{profileId}',
    'GET /profiles/{profileId}/watchlist', 'POST /profiles/{profileId}/watchlist',
    'PATCH /profiles/{profileId}/watchlist/{itemId}', 'DELETE /profiles/{profileId}/watchlist/{itemId}',
    'POST /recommendations', 'POST /recommendations/group', 'GET /admin/users', 'GET /admin/stats', 'GET /admin/model', 'GET /health',
  ]) {
    assert.ok(documented.includes(endpoint), `${endpoint} is missing from docs/openapi.yaml`);
  }
});

test('health check and unknown routes', async () => {
  const health = await request('GET', '/health');
  assert.deepEqual([health.status, health.data], [200, { status: 'ok' }]);

  const missing = await request('GET', '/nope');
  assert.deepEqual([missing.status, missing.data.error], [404, messages.notFound]);
});

test('register validates input and rejects a taken email', async () => {
  let result = await request('POST', '/auth/register', { body: { email: 'not-an-email', password: 'x' } });
  assert.deepEqual([result.status, result.data.error], [400, messages.invalidEmail]);

  result = await request('POST', '/auth/register', { body: { email: 'user@test.com', password: '' } });
  assert.deepEqual([result.status, result.data.error], [400, messages.passwordRequired]);

  // 8 to 72 characters.
  for (const password of ['short', 'x'.repeat(73)]) {
    result = await request('POST', '/auth/register', { body: { email: 'user@test.com', password } });
    assert.deepEqual([result.status, result.data.error], [400, messages.passwordRequired]);
  }

  result = await request('POST', '/auth/register', { body: { email: 'user@test.com', password: 'userpass' } });
  assert.deepEqual([result.status, result.data.message], [201, messages.registered]);

  // Emails are stored in lowercase, so a different case is still the same account.
  result = await request('POST', '/auth/register', { body: { email: 'USER@test.com', password: 'otherpass' } });
  assert.deepEqual([result.status, result.data.error], [409, messages.emailTaken]);
});

test('register cannot choose a role: everyone starts as a regular user', async () => {
  const result = await request('POST', '/auth/register', { body: { email: 'sneaky@test.com', password: 'sneakypass', role: 'admin' } });
  assert.equal(result.status, 201);
  assert.equal(db.users.find((u) => u.email === 'sneaky@test.com').role, 'user');
});

test('security headers are set, and login attempts are rate limited per address', async () => {
  const health = await fetch(`${baseUrl}/health`);
  assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(health.headers.get('strict-transport-security'));

  // A second app with a tiny limit, so the test does not need 100 requests.
  const original = config.authRateLimit;
  config.authRateLimit = { windowMs: 60000, max: 3 };
  const limited = new App(db, auth, new FakeClassifier(), tmdb).app.listen(0);
  config.authRateLimit = original;
  await new Promise((resolve) => limited.once('listening', resolve));
  try {
    const url = `http://127.0.0.1:${limited.address().port}/api/v1/auth/login`;
    const attempt = () => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'user@test.com', password: 'wrong' }) });
    for (let i = 0; i < 3; i += 1) {
      assert.equal((await attempt()).status, 401);
    }
    const blocked = await attempt();
    assert.equal(blocked.status, 429);
    assert.equal((await blocked.json()).error, messages.tooManyAttempts);
  } finally {
    await new Promise((resolve) => limited.close(resolve));
  }
});

test('login sets an httpOnly cookie, and gives one message for any wrong login', async () => {
  for (const body of [
    { email: 'user@test.com', password: 'wrong' },
    { email: 'nobody@test.com', password: 'userpass' },
    { email: 'user@test.com' },
  ]) {
    const result = await request('POST', '/auth/login', { body });
    assert.ok([400, 401].includes(result.status));
    assert.equal(result.data.error, messages.badCredentials);
  }

  const result = await request('POST', '/auth/login', { body: { email: 'user@test.com', password: 'userpass' } });
  assert.equal(result.status, 200);
  assert.match(result.cookie, /^token=/);
  assert.match(result.cookie, /HttpOnly/);
  assert.match(result.cookie, /SameSite=Lax/);
  assert.match(result.cookie, /Max-Age=3600/);
});

test('/users/me needs a valid login and counts API calls', async () => {
  let result = await request('GET', '/users/me');
  assert.deepEqual([result.status, result.data.error], [401, messages.notLoggedIn]);

  result = await request('GET', '/users/me', { cookie: 'token=garbage' });
  assert.deepEqual([result.status, result.data.error], [401, messages.sessionExpired]);

  const cookie = await logIn('user@test.com', 'userpass');
  const first = await request('GET', '/users/me', { cookie });
  assert.equal(first.status, 200);
  assert.equal(first.data.email, 'user@test.com');
  assert.equal(first.data.role, 'user');

  const second = await request('GET', '/users/me', { cookie });
  assert.equal(second.data.apiCalls, first.data.apiCalls + 1);
});

test('the 20 free calls: counted by the server, flagged at 20, and the service keeps working', async () => {
  await request('POST', '/auth/register', { body: { email: 'counter@test.com', password: 'counterpass' } });
  const cookie = await logIn('counter@test.com', 'counterpass');

  // Register and login are not counted, so the first counted call is number 1.
  let result = await request('GET', '/users/me', { cookie });
  assert.equal(result.data.apiCalls, 1);
  assert.equal(result.headers.get('x-api-calls-used'), '1');
  assert.equal(result.headers.get('x-free-calls-limit'), '20');
  assert.equal(result.headers.get('x-free-calls-exhausted'), 'false');
  assert.equal(result.data.freeCallsExhausted, false);

  for (let call = 2; call <= 19; call += 1) {
    result = await request('GET', '/users/me', { cookie });
  }
  assert.equal(result.headers.get('x-free-calls-exhausted'), 'false');

  // Call 20 uses up the allowance...
  result = await request('GET', '/users/me', { cookie });
  assert.deepEqual([result.status, result.data.apiCalls, result.data.freeCallsExhausted], [200, 20, true]);
  assert.equal(result.headers.get('x-free-calls-exhausted'), 'true');

  // ...and call 21 still works: the service continues, it is only flagged.
  result = await request('GET', '/users/me', { cookie });
  assert.deepEqual([result.status, result.data.apiCalls, result.data.freeCallsExhausted], [200, 21, true]);

  // The route pattern is what gets stored, with the API version in front.
  assert.equal(db.calls.at(-1).endpoint, '/api/v1/users/me');
  assert.equal(db.calls.at(-1).method, 'GET');
});

test('profiles: create, list, rename and delete, with unique names and a limit of 5', async () => {
  await request('POST', '/auth/register', { body: { email: 'viewer@test.com', password: 'viewerpass' } });
  const cookie = await logIn('viewer@test.com', 'viewerpass');

  let result = await request('GET', '/profiles');
  assert.equal(result.status, 401);

  result = await request('POST', '/profiles', { body: { name: '   ' }, cookie });
  assert.deepEqual([result.status, result.data.error], [400, messages.profileNameInvalid]);
  result = await request('POST', '/profiles', { body: { name: 'x'.repeat(31) }, cookie });
  assert.deepEqual([result.status, result.data.error], [400, messages.profileNameInvalid]);

  // user_id in the body is ignored: the profile belongs to whoever is logged in.
  result = await request('POST', '/profiles', { body: { name: 'Sam', user_id: 1 }, cookie });
  assert.equal(result.status, 201);
  const samId = result.data.id;
  assert.equal(db.profiles.find((p) => p.id === samId).user_id, db.users.find((u) => u.email === 'viewer@test.com').id);

  // Names are unique within the account, ignoring upper/lower case.
  result = await request('POST', '/profiles', { body: { name: 'SAM' }, cookie });
  assert.deepEqual([result.status, result.data.error], [409, messages.profileNameTaken]);

  result = await request('PATCH', `/profiles/${samId}`, { body: { name: 'Sam 2' }, cookie });
  assert.deepEqual([result.status, result.data.name], [200, 'Sam 2']);
  // Tastes (used for movie night) are saved on the profile; an empty string clears one.
  result = await request('PATCH', `/profiles/${samId}`, { body: { likes: 'funny movies', avoid: 'scary' }, cookie });
  assert.deepEqual([result.status, result.data.name, result.data.likes, result.data.avoid], [200, 'Sam 2', 'funny movies', 'scary']);
  result = await request('PATCH', `/profiles/${samId}`, { body: { avoid: '' }, cookie });
  assert.deepEqual([result.data.likes, result.data.avoid], ['funny movies', '']);
  result = await request('PATCH', `/profiles/${samId}`, { body: { likes: 'x'.repeat(301) }, cookie });
  assert.deepEqual([result.status, result.data.error], [400, messages.tasteInvalid]);
  result = await request('PATCH', `/profiles/${samId}`, { body: { likes: 42 }, cookie });
  assert.deepEqual([result.status, result.data.error], [400, messages.tasteInvalid]);
  result = await request('PATCH', `/profiles/${samId}`, { body: { user_id: 1 }, cookie });
  assert.deepEqual([result.status, result.data.error], [400, messages.nothingToUpdate]);
  result = await request('PATCH', '/profiles/abc', { body: { name: 'x' }, cookie });
  assert.deepEqual([result.status, result.data.error], [400, messages.invalidId]);

  for (const name of ['Two', 'Three', 'Four', 'Five']) {
    assert.equal((await request('POST', '/profiles', { body: { name }, cookie })).status, 201);
  }
  result = await request('POST', '/profiles', { body: { name: 'Six' }, cookie });
  assert.deepEqual([result.status, result.data.error], [409, messages.profileLimitReached]);

  result = await request('GET', '/profiles', { cookie });
  assert.equal(result.data.length, 5);

  const deleted = await fetch(`${baseUrl}/profiles/${samId}`, { method: 'DELETE', headers: { Cookie: cookie } });
  assert.equal(deleted.status, 204);
  result = await request('GET', '/profiles', { cookie });
  assert.equal(result.data.length, 4);
});

test("profiles: one account cannot see, rename or delete another account's profile", async () => {
  const ownerCookie = await logIn('viewer@test.com', 'viewerpass');
  const otherCookie = await logIn('user@test.com', 'userpass');
  const { data: [ownerProfile] } = await request('GET', '/profiles', { cookie: ownerCookie });

  const other = await request('GET', '/profiles', { cookie: otherCookie });
  assert.deepEqual(other.data, []);

  let result = await request('PATCH', `/profiles/${ownerProfile.id}`, { body: { name: 'Mine' }, cookie: otherCookie });
  assert.deepEqual([result.status, result.data.error], [404, messages.profileNotFound]);

  const response = await fetch(`${baseUrl}/profiles/${ownerProfile.id}`, { method: 'DELETE', headers: { Cookie: otherCookie } });
  assert.equal(response.status, 404);
  assert.ok(db.profiles.some((p) => p.id === ownerProfile.id), 'the profile must still exist');
});

test('watchlist: add, list, update, remove, with validation and no mass assignment', async () => {
  const cookie = await logIn('viewer@test.com', 'viewerpass');
  const { data: [profile] } = await request('GET', '/profiles', { cookie });
  const path = `/profiles/${profile.id}/watchlist`;

  let result = await request('POST', path, {
    body: { tmdbId: 603, title: 'The Matrix', year: '1999', poster: 'https://image.tmdb.org/t/p/w342/m.jpg', id: 999, profileId: 1 },
    cookie,
  });
  assert.equal(result.status, 201);
  assert.notEqual(result.data.id, 999, 'a client cannot choose the id');
  assert.deepEqual([result.data.status, result.data.rating, result.data.notes], ['to_watch', null, '']);
  const itemId = result.data.id;

  result = await request('POST', path, { body: { tmdbId: 603, title: 'The Matrix' }, cookie });
  assert.deepEqual([result.status, result.data.error], [409, messages.itemExists]);
  result = await request('POST', path, { body: { tmdbId: 'x', title: 'A' }, cookie });
  assert.deepEqual([result.status, result.data.error], [400, messages.itemInvalid]);
  result = await request('POST', path, { body: { tmdbId: 5, title: 'A', poster: 'http://evil.example/x.png' }, cookie });
  assert.deepEqual([result.status, result.data.error], [400, messages.itemPosterInvalid]);

  // Only status, rating and notes can change; the title in the body is ignored.
  result = await request('PATCH', `${path}/${itemId}`, { body: { status: 'watched', rating: 5, notes: 'great', title: 'Hacked' }, cookie });
  assert.deepEqual([result.status, result.data.status, result.data.rating, result.data.title], [200, 'watched', 5, 'The Matrix']);
  result = await request('PATCH', `${path}/${itemId}`, { body: { rating: 9 }, cookie });
  assert.deepEqual([result.status, result.data.error], [400, messages.itemRatingInvalid]);
  result = await request('PATCH', `${path}/${itemId}`, { body: {}, cookie });
  assert.deepEqual([result.status, result.data.error], [400, messages.nothingToUpdate]);

  result = await request('GET', `${path}?status=watched`, { cookie });
  assert.deepEqual([result.status, result.data.length], [200, 1]);
  result = await request('GET', `${path}?status=to_watch`, { cookie });
  assert.equal(result.data.length, 0);
  result = await request('GET', `${path}?status=nope`, { cookie });
  assert.deepEqual([result.status, result.data.error], [400, messages.itemStatusInvalid]);

  const removed = await fetch(`${baseUrl}${path}/${itemId}`, { method: 'DELETE', headers: { Cookie: cookie } });
  assert.equal(removed.status, 204);
  const again = await fetch(`${baseUrl}${path}/${itemId}`, { method: 'DELETE', headers: { Cookie: cookie } });
  assert.equal(again.status, 404);
});

test("watchlist: another account cannot read or change a profile's list, and deleting a profile removes it", async () => {
  const ownerCookie = await logIn('viewer@test.com', 'viewerpass');
  const otherCookie = await logIn('user@test.com', 'userpass');
  const { data: [profile] } = await request('GET', '/profiles', { cookie: ownerCookie });
  const path = `/profiles/${profile.id}/watchlist`;
  const saved = await request('POST', path, { body: { tmdbId: 7, title: 'Seven' }, cookie: ownerCookie });

  for (const [method, url, body] of [
    ['GET', path], ['POST', path, { tmdbId: 8, title: 'Eight' }],
    ['PATCH', `${path}/${saved.data.id}`, { rating: 1 }], ['DELETE', `${path}/${saved.data.id}`],
  ]) {
    const response = await fetch(baseUrl + url, {
      method,
      headers: { Cookie: otherCookie, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    assert.equal(response.status, 404, `${method} ${url} must be 404 for another account`);
  }
  assert.equal(db.items.find((i) => i.id === saved.data.id).rating, null, 'the item must be untouched');

  await fetch(`${baseUrl}/profiles/${profile.id}`, { method: 'DELETE', headers: { Cookie: ownerCookie } });
  assert.equal(db.items.filter((i) => i.profileId === profile.id).length, 0);
});

test('movie night: combines several profiles, anyone can veto a genre, and only your own profiles work', async (t) => {
  t.mock.method(console, 'error', () => {});
  await request('POST', '/auth/register', { body: { email: 'group@test.com', password: 'grouppass1' } });
  const cookie = await logIn('group@test.com', 'grouppass1');
  const otherCookie = await logIn('user@test.com', 'userpass');
  const makeProfile = async (name, likes, avoid = '') => {
    const { data } = await request('POST', '/profiles', { body: { name }, cookie });
    await request('PATCH', `/profiles/${data.id}`, { body: { likes, avoid }, cookie });
    return data.id;
  };
  const sam = await makeProfile('Sam', 'funny cartoon');
  const alex = await makeProfile('Alex', 'funny', 'scary');
  const kim = await makeProfile('Kim', 'scary action');
  const group = (body, who = cookie) => request('POST', '/recommendations/group', { body, cookie: who });

  // Login and input checks.
  assert.equal((await request('POST', '/recommendations/group', { body: { profileIds: [sam, alex] } })).status, 401);
  for (const profileIds of [undefined, 'sam', [sam], [sam, sam], [sam, 'x'], [1, 2, 3, 4, 5, 6]]) {
    const result = await group({ profileIds });
    assert.deepEqual([result.status, result.data.error], [400, messages.groupProfilesInvalid], JSON.stringify(profileIds));
  }

  // Someone else's profiles (or missing ones) are a 404, and nothing is counted.
  const callsBefore = db.calls.length;
  let result = await group({ profileIds: [sam, alex] }, otherCookie);
  assert.deepEqual([result.status, result.data.error], [404, messages.profileNotFound]);
  result = await group({ profileIds: [sam, 99999] });
  assert.equal(result.status, 404);
  assert.equal(db.calls.length, callsBefore);

  // Nobody has said what they like.
  const blank1 = await makeProfile('Blank1', '');
  const blank2 = await makeProfile('Blank2', '');
  result = await group({ profileIds: [blank1, blank2] });
  assert.deepEqual([result.status, result.data.error], [400, messages.groupNeedsLikes]);

  // Happy path. Sam: comedy + animation. Alex: comedy, avoids horror. Kim: horror + action.
  // Horror is vetoed by Alex; comedy has 2 votes (top); action and animation have 1 (fallback).
  tmdb.perGenre = true;
  const countBefore = db.calls.length;
  result = await group({ profileIds: [sam, alex, kim] });
  tmdb.perGenre = false;
  assert.equal(result.status, 200);
  assert.deepEqual(result.data.genres, ['comedy', 'action', 'animation']);
  assert.deepEqual(result.data.vetoed, ['horror']);
  assert.deepEqual(result.data.members.find((m) => m.name === 'Kim').likedGenres, ['horror', 'action']);
  assert.deepEqual(result.data.members.find((m) => m.name === 'Alex').avoidedGenres, ['horror']);
  assert.deepEqual(result.data.movies.map((m) => m.id), [35, 28, 16]); // comedy first, then the fallback genres
  assert.deepEqual(tmdb.requests.at(-2), { likedIds: [35], avoidIds: [27] });
  assert.deepEqual(tmdb.requests.at(-1), { likedIds: [28, 16], avoidIds: [27] });
  assert.equal(db.calls.length, countBefore + 1, 'one movie night search is one API call');
  assert.equal(db.calls.at(-1).endpoint, '/api/v1/recommendations/group');
  assert.equal(result.headers.get('x-free-calls-limit'), '20');

  // Everything anyone likes is vetoed: a normal empty answer, not an error.
  // (An account holds at most 5 profiles, so the two blank profiles are reused.)
  const retaste = (id, likes, avoid = '') => request('PATCH', `/profiles/${id}`, { body: { likes, avoid }, cookie });
  await retaste(blank1, 'scary', 'funny');
  const veto = blank1;
  result = await group({ profileIds: [alex, veto] });
  assert.deepEqual([result.status, result.data.movies], [200, []]);

  // Model and TMDB failures get their own messages.
  await retaste(blank2, 'break-model');
  const broken = blank2;
  result = await group({ profileIds: [sam, broken] });
  assert.deepEqual([result.status, result.data.error], [500, messages.modelFailed]);
  tmdb.fail = true;
  result = await group({ profileIds: [sam, alex] });
  tmdb.fail = false;
  assert.deepEqual([result.status, result.data.error], [500, messages.tmdbFailed]);
});

test('only admins can list users, and password hashes are never sent', async () => {
  const userCookie = await logIn('user@test.com', 'userpass');
  let result = await request('GET', '/admin/users', { cookie: userCookie });
  assert.deepEqual([result.status, result.data.error], [403, messages.notAdmin]);

  const adminCookie = await logIn('admin@test.com', 'adminpass');
  result = await request('GET', '/admin/users', { cookie: adminCookie });
  assert.equal(result.status, 200);
  // Every account the tests created is listed.
  assert.deepEqual(result.data.map((u) => u.email).sort(), db.users.map((u) => u.email).sort());
  for (const user of result.data) {
    assert.equal(user.password_hash, undefined);
  }

  // Table B numbers come from the server: the counter account made 21 calls, the viewer has profiles.
  const counter = result.data.find((u) => u.email === 'counter@test.com');
  assert.equal(counter.totalRequests, 21);
  assert.ok(result.data.find((u) => u.email === 'viewer@test.com').profileCount >= 1);
});

test('the model file report is admin-only', async () => {
  let result = await request('GET', '/admin/model');
  assert.equal(result.status, 401);

  const userCookie = await logIn('user@test.com', 'userpass');
  result = await request('GET', '/admin/model', { cookie: userCookie });
  assert.deepEqual([result.status, result.data.error], [403, messages.notAdmin]);

  const adminCookie = await logIn('admin@test.com', 'adminpass');
  result = await request('GET', '/admin/model', { cookie: adminCookie });
  assert.equal(result.status, 200);
  assert.deepEqual(Object.keys(result.data).sort(), ['downloadAllowed', 'exists', 'file', 'model', 'modifiedAt', 'sizeMB']);
  assert.equal(result.data.exists, true);
});

test('admin endpoint statistics (Table A) come from the server and are admin-only', async () => {
  let result = await request('GET', '/admin/stats');
  assert.equal(result.status, 401);

  const userCookie = await logIn('user@test.com', 'userpass');
  result = await request('GET', '/admin/stats', { cookie: userCookie });
  assert.deepEqual([result.status, result.data.error], [403, messages.notAdmin]);

  const adminCookie = await logIn('admin@test.com', 'adminpass');
  result = await request('GET', '/admin/stats', { cookie: adminCookie });
  assert.equal(result.status, 200);
  for (const row of result.data) {
    assert.ok(row.method && row.endpoint.startsWith('/api/v1/') && Number.isInteger(row.totalRequests));
  }
  // Route patterns, not real ids, so all watchlist items group under one endpoint.
  const endpoints = result.data.map((row) => `${row.method} ${row.endpoint}`);
  assert.ok(endpoints.includes('PATCH /api/v1/profiles/:profileId/watchlist/:itemId'));
  assert.ok(endpoints.includes('GET /api/v1/users/me'));
  assert.equal(result.data.find((r) => r.endpoint === '/api/v1/users/me').totalRequests, db.calls.filter((c) => c.endpoint === '/api/v1/users/me').length);
});

test('recommendations: bad input gets a 400 and is not counted as an API call', async () => {
  const cookie = await logIn('user@test.com', 'userpass');
  const callsBefore = db.calls.length;

  const cases = [
    [{ likes: 42 }, messages.textMustBeString],
    [{ likes: '   ' }, messages.likesRequired],
    [{ likes: 'a'.repeat(301) }, messages.textTooLong],
    [{ likes: 'funny', avoid: 'a'.repeat(301) }, messages.textTooLong],
  ];
  for (const [body, error] of cases) {
    const result = await request('POST', '/recommendations', { body, cookie });
    assert.deepEqual([result.status, result.data.error], [400, error]);
  }
  assert.equal(db.calls.length, callsBefore);
});

test('recommendations: genres go to TMDB as IDs, and avoided genres win', async () => {
  const cookie = await logIn('user@test.com', 'userpass');

  let result = await request('POST', '/recommendations', { body: { likes: 'funny', avoid: 'scary' }, cookie });
  assert.equal(result.status, 200);
  assert.deepEqual(result.data.genres, ['comedy']);
  assert.equal(result.data.movies[0].title, 'Test Movie');
  assert.deepEqual(tmdb.requests.at(-1), { likedIds: [35], avoidIds: [27] });

  // Liked and avoided are the same genre: nothing is left, so TMDB is not called.
  const tmdbCallsBefore = tmdb.requests.length;
  result = await request('POST', '/recommendations', { body: { likes: 'scary', avoid: 'scary' }, cookie });
  assert.deepEqual([result.status, result.data], [200, { genres: [], movies: [] }]);
  assert.equal(tmdb.requests.length, tmdbCallsBefore);
});

test('recommendations: model and TMDB failures get their own messages', async (t) => {
  t.mock.method(console, 'error', () => {}); // the route logs these errors; keep the test output clean
  const cookie = await logIn('user@test.com', 'userpass');

  let result = await request('POST', '/recommendations', { body: { likes: 'break-model' }, cookie });
  assert.deepEqual([result.status, result.data.error], [500, messages.modelFailed]);

  tmdb.fail = true;
  result = await request('POST', '/recommendations', { body: { likes: 'funny' }, cookie });
  tmdb.fail = false;
  assert.deepEqual([result.status, result.data.error], [500, messages.tmdbFailed]);
});

test('bad requests and unexpected errors go through the error handler', async (t) => {
  t.mock.method(console, 'error', () => {});

  let result = await request('POST', '/auth/login', { rawBody: '{not json' });
  assert.deepEqual([result.status, result.data.error], [400, messages.badRequest]);

  // Over the 10kb body limit.
  result = await request('POST', '/auth/login', { body: { email: 'a@b.co', password: 'x'.repeat(20000) } });
  assert.deepEqual([result.status, result.data.error], [413, messages.badRequest]);

  // A thrown error in an async route becomes a 500, not a crash or a hanging request.
  db.failNextQuery = true;
  result = await request('POST', '/auth/login', { body: { email: 'user@test.com', password: 'userpass' } });
  assert.deepEqual([result.status, result.data.error], [500, messages.serverError]);
});

test('login returns the role, so the client needs no extra call to pick a page', async () => {
  let result = await request('POST', '/auth/login', { body: { email: 'user@test.com', password: 'userpass' } });
  assert.equal(result.data.role, 'user');
  result = await request('POST', '/auth/login', { body: { email: 'admin@test.com', password: 'adminpass' } });
  assert.equal(result.data.role, 'admin');
});

test('tokens: expired, forged and orphaned tokens are rejected, and role changes apply at once', async () => {
  const user = db.users.find((u) => u.email === 'user@test.com');

  const expired = jwt.sign({ id: user.id }, authConfig.jwtSecret, { algorithm: 'HS256', expiresIn: -10 });
  let result = await request('GET', '/users/me', { cookie: `token=${expired}` });
  assert.deepEqual([result.status, result.data.error], [401, messages.sessionExpired]);

  const wrongKey = jwt.sign({ id: user.id }, 'some-other-secret', { algorithm: 'HS256' });
  result = await request('GET', '/users/me', { cookie: `token=${wrongKey}` });
  assert.equal(result.status, 401);

  // A token signed with "none" (no signature at all) must not be accepted.
  const unsigned = jwt.sign({ id: user.id }, '', { algorithm: 'none' });
  result = await request('GET', '/users/me', { cookie: `token=${unsigned}` });
  assert.equal(result.status, 401);

  // A valid token for an account that no longer exists.
  const orphan = jwt.sign({ id: 9999 }, authConfig.jwtSecret, { algorithm: 'HS256', expiresIn: 60 });
  result = await request('GET', '/users/me', { cookie: `token=${orphan}` });
  assert.deepEqual([result.status, result.data.error], [401, messages.sessionExpired]);

  // The role in the database decides, not anything inside the token.
  const cookie = await logIn('user@test.com', 'userpass');
  user.role = 'admin';
  result = await request('GET', '/admin/stats', { cookie });
  user.role = 'user';
  assert.equal(result.status, 200);
  result = await request('GET', '/admin/stats', { cookie });
  assert.equal(result.status, 403);
});

test('logout clears the cookie', async () => {
  const result = await request('POST', '/auth/logout');
  assert.deepEqual([result.status, result.data.message], [200, messages.loggedOut]);
  assert.match(result.cookie, /^token=;/);
  assert.match(result.cookie, /Expires=Thu, 01 Jan 1970/);
});
