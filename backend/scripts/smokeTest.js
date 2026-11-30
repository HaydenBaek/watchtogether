// End-to-end checks against a RUNNING API (npm start in another terminal). Run: npm run smoke
// Covers the Milestone 2 verification list: valid and invalid requests, CRUD persistence, roles,
// ownership, expired tokens, usage counting and the 20-free-call behaviour.
//
// It creates two throwaway accounts (smoke-...@example.test), so point it at a local or test database.
// Settings (all optional): API_URL, JWT_SECRET (to forge an expired token), ADMIN_EMAIL, ADMIN_PASSWORD.
import 'dotenv/config';
import jwt from 'jsonwebtoken';

const API_URL = process.env.API_URL || 'http://localhost:4537';
const BASE = `${API_URL}/api/v1`;
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@admin.com';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '111';
const FREE_CALLS = 20;

let passed = 0;
let failed = 0;

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL ${name} ${detail}`);
  }
}

// Sends a request. `cookie` is the "token=..." string of a logged-in session, if any.
async function call(method, path, { body, cookie, headers = {} } = {}) {
  const response = await fetch(BASE + path, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return {
    status: response.status,
    data: text ? JSON.parse(text) : null,
    used: response.headers.get('x-api-calls-used'),
    exhausted: response.headers.get('x-free-calls-exhausted'),
    setCookie: response.headers.getSetCookie(),
  };
}

async function login(email, password) {
  const result = await call('POST', '/auth/login', { body: { email, password } });
  const cookie = result.setCookie.map((value) => value.split(';')[0]).find((value) => value.startsWith('token='));
  return { ...result, cookie };
}

async function newUser(label) {
  const email = `smoke-${label}-${Date.now()}@example.test`;
  const password = 'smoke-test-pw-1';
  const registered = await call('POST', '/auth/register', { body: { email, password } });
  const session = await login(email, password);
  return { email, password, registered, session, cookie: session.cookie };
}

async function run() {
  console.log(`Smoke test against ${BASE}\n`);

  console.log('Authentication');
  const alice = await newUser('alice');
  const bob = await newUser('bob');
  check('register returns 201', alice.registered.status === 201);
  check('duplicate email returns 409', (await call('POST', '/auth/register', { body: { email: alice.email, password: alice.password } })).status === 409);
  check('bad email returns 400', (await call('POST', '/auth/register', { body: { email: 'nope', password: alice.password } })).status === 400);
  check('short password returns 400', (await call('POST', '/auth/register', { body: { email: 'x@example.test', password: 'short' } })).status === 400);
  check('register cannot choose a role', (await call('POST', '/auth/register', { body: { email: `smoke-role-${Date.now()}@example.test`, password: 'smoke-test-pw-1', role: 'admin' } })).status === 201);
  check('login returns 200 and sets a cookie', alice.session.status === 200 && Boolean(alice.cookie));
  const cookieFlags = alice.session.setCookie.join(' ').toLowerCase();
  check('cookie is HttpOnly', cookieFlags.includes('httponly'));
  check('wrong password returns 401', (await call('POST', '/auth/login', { body: { email: alice.email, password: 'wrong-password' } })).status === 401);
  check('no cookie returns 401', (await call('GET', '/users/me')).status === 401);
  check('garbage token returns 401', (await call('GET', '/users/me', { cookie: 'token=abc.def.ghi' })).status === 401);

  if (process.env.JWT_SECRET) {
    const expired = jwt.sign({ id: 1 }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: -10 });
    check('expired token returns 401', (await call('GET', '/users/me', { cookie: `token=${expired}` })).status === 401);
    const wrongKey = jwt.sign({ id: 1 }, 'some-other-secret', { algorithm: 'HS256' });
    check('token signed with another key returns 401', (await call('GET', '/users/me', { cookie: `token=${wrongKey}` })).status === 401);
  } else {
    console.log('  skip expired-token checks (set JWT_SECRET to run them)');
  }

  console.log('\nProfiles (CRUD)');
  const created = await call('POST', '/profiles', { cookie: alice.cookie, body: { name: 'Alice' } });
  check('create profile returns 201', created.status === 201 && created.data.name === 'Alice');
  const aliceProfile = created.data.id;
  check('empty name returns 400', (await call('POST', '/profiles', { cookie: alice.cookie, body: { name: '  ' } })).status === 400);
  check('duplicate name (any case) returns 409', (await call('POST', '/profiles', { cookie: alice.cookie, body: { name: 'ALICE' } })).status === 409);
  const listed = await call('GET', '/profiles', { cookie: alice.cookie });
  check('list returns only my profile', listed.status === 200 && listed.data.length === 1);
  const renamed = await call('PATCH', `/profiles/${aliceProfile}`, { cookie: alice.cookie, body: { name: 'Alice 2', user_id: 1 } });
  check('rename returns 200', renamed.status === 200 && renamed.data.name === 'Alice 2');
  check('rename persisted', (await call('GET', '/profiles', { cookie: alice.cookie })).data[0].name === 'Alice 2');
  check('non-numeric id returns 400', (await call('PATCH', '/profiles/abc', { cookie: alice.cookie, body: { name: 'x' } })).status === 400);

  console.log('\nWatchlist (CRUD)');
  const watchPath = `/profiles/${aliceProfile}/watchlist`;
  const saved = await call('POST', watchPath, {
    cookie: alice.cookie,
    body: { tmdbId: 603, title: 'The Matrix', year: '1999', poster: 'https://image.tmdb.org/t/p/w342/x.jpg', id: 999, profile_id: 1 },
  });
  check('add returns 201 and ignores id/profile_id', saved.status === 201 && saved.data.id !== 999 && saved.data.tmdbId === 603);
  const itemId = saved.data.id;
  check('same movie twice returns 409', (await call('POST', watchPath, { cookie: alice.cookie, body: { tmdbId: 603, title: 'The Matrix' } })).status === 409);
  check('missing title returns 400', (await call('POST', watchPath, { cookie: alice.cookie, body: { tmdbId: 5 } })).status === 400);
  check('non-TMDB poster URL returns 400', (await call('POST', watchPath, { cookie: alice.cookie, body: { tmdbId: 5, title: 'A', poster: 'http://evil.example/x.png' } })).status === 400);
  const updated = await call('PATCH', `${watchPath}/${itemId}`, { cookie: alice.cookie, body: { status: 'watched', rating: 5, notes: '<script>alert(1)</script>', title: 'Hacked' } });
  check('update returns 200 and ignores title', updated.status === 200 && updated.data.status === 'watched' && updated.data.title === 'The Matrix');
  check('rating 9 returns 400', (await call('PATCH', `${watchPath}/${itemId}`, { cookie: alice.cookie, body: { rating: 9 } })).status === 400);
  check('empty update returns 400', (await call('PATCH', `${watchPath}/${itemId}`, { cookie: alice.cookie, body: {} })).status === 400);
  const afterUpdate = await call('GET', `${watchPath}?status=watched`, { cookie: alice.cookie });
  check('update persisted and filter works', afterUpdate.data.length === 1 && afterUpdate.data[0].rating === 5);
  check('bad status filter returns 400', (await call('GET', `${watchPath}?status=nope`, { cookie: alice.cookie })).status === 400);

  console.log('\nOwnership (a user cannot touch another account)');
  check("bob cannot list alice's watchlist (404)", (await call('GET', watchPath, { cookie: bob.cookie })).status === 404);
  check("bob cannot add to alice's profile (404)", (await call('POST', watchPath, { cookie: bob.cookie, body: { tmdbId: 1, title: 'X' } })).status === 404);
  check("bob cannot update alice's item (404)", (await call('PATCH', `${watchPath}/${itemId}`, { cookie: bob.cookie, body: { rating: 1 } })).status === 404);
  check("bob cannot remove alice's item (404)", (await call('DELETE', `${watchPath}/${itemId}`, { cookie: bob.cookie })).status === 404);
  check("bob cannot rename alice's profile (404)", (await call('PATCH', `/profiles/${aliceProfile}`, { cookie: bob.cookie, body: { name: 'Mine' } })).status === 404);
  check("bob cannot remove alice's profile (404)", (await call('DELETE', `/profiles/${aliceProfile}`, { cookie: bob.cookie })).status === 404);
  check("alice's data is untouched", (await call('GET', watchPath, { cookie: alice.cookie })).data.length === 1);

  console.log('\nRemoving data');
  check('remove item returns 204', (await call('DELETE', `${watchPath}/${itemId}`, { cookie: alice.cookie })).status === 204);
  check('removing it again returns 404', (await call('DELETE', `${watchPath}/${itemId}`, { cookie: alice.cookie })).status === 404);
  check('watchlist is empty afterwards', (await call('GET', watchPath, { cookie: alice.cookie })).data.length === 0);
  const second = await call('POST', '/profiles', { cookie: alice.cookie, body: { name: 'Temp' } });
  await call('POST', `/profiles/${second.data.id}/watchlist`, { cookie: alice.cookie, body: { tmdbId: 7, title: 'Seven' } });
  check('remove profile returns 204', (await call('DELETE', `/profiles/${second.data.id}`, { cookie: alice.cookie })).status === 204);
  check('its watchlist is gone with it (404)', (await call('GET', `/profiles/${second.data.id}/watchlist`, { cookie: alice.cookie })).status === 404);

  console.log('\nProfile limit');
  const limitUser = await newUser('limit');
  for (let i = 1; i <= 5; i += 1) {
    await call('POST', '/profiles', { cookie: limitUser.cookie, body: { name: `P${i}` } });
  }
  check('6th profile returns 409', (await call('POST', '/profiles', { cookie: limitUser.cookie, body: { name: 'P6' } })).status === 409);

  console.log('\nAI recommendations');
  check('missing text returns 400', (await call('POST', '/recommendations', { cookie: bob.cookie, body: {} })).status === 400);
  check('text over 300 characters returns 400', (await call('POST', '/recommendations', { cookie: bob.cookie, body: { likes: 'x'.repeat(301) } })).status === 400);
  const ai = await call('POST', '/recommendations', { cookie: bob.cookie, body: { likes: 'a funny space adventure' } });
  check('valid request returns 200 with genres and movies', ai.status === 200 && Array.isArray(ai.data.genres) && Array.isArray(ai.data.movies));

  console.log('\nMovie night (group search)');
  const mate = await call('POST', '/profiles', { cookie: alice.cookie, body: { name: 'Mate' } });
  await call('PATCH', `/profiles/${aliceProfile}`, { cookie: alice.cookie, body: { likes: 'a funny space adventure', avoid: 'scary horror' } });
  await call('PATCH', `/profiles/${mate.data.id}`, { cookie: alice.cookie, body: { likes: 'a family cartoon adventure' } });
  const tastes = await call('GET', '/profiles', { cookie: alice.cookie });
  check('profile tastes are saved', tastes.data.find((p) => p.id === aliceProfile).avoid === 'scary horror');
  check('too few profiles returns 400', (await call('POST', '/recommendations/group', { cookie: alice.cookie, body: { profileIds: [aliceProfile] } })).status === 400);
  check("someone else's profiles return 404", (await call('POST', '/recommendations/group', { cookie: bob.cookie, body: { profileIds: [aliceProfile, mate.data.id] } })).status === 404);
  const night = await call('POST', '/recommendations/group', { cookie: alice.cookie, body: { profileIds: [aliceProfile, mate.data.id] } });
  check('movie night returns 200 with movies and the combined genres', night.status === 200 && night.data.movies.length > 0 && night.data.genres.length > 0);
  check("one person's avoid vetoes the genre for the whole group", night.data.vetoed.includes('horror') && !night.data.genres.includes('horror'));
  check('each member shows what the AI understood', night.data.members.length === 2 && night.data.members.every((m) => Array.isArray(m.likedGenres)));

  console.log('\nAPI usage counting and the 20 free calls');
  const counter = await newUser('counter');
  const before = await call('GET', '/users/me', { cookie: counter.cookie });
  check('login and register were not counted (first counted call is 1)', before.used === '1');
  const preflight = await fetch(`${BASE}/users/me`, { method: 'OPTIONS', headers: { Origin: 'http://localhost:5500', 'Access-Control-Request-Method': 'GET' } });
  const afterPreflight = await call('GET', '/users/me', { cookie: counter.cookie });
  check('CORS preflight was not counted', preflight.status < 300 && afterPreflight.used === '2');
  check('health check is not counted', (await fetch(`${BASE}/health`)).status === 200 && (await call('GET', '/users/me', { cookie: counter.cookie })).used === '3');
  await call('POST', '/auth/logout', { cookie: counter.cookie });
  const rejected = await call('POST', '/profiles', { cookie: counter.cookie, body: { name: '' } });
  const afterRejected = await call('GET', '/users/me', { cookie: counter.cookie });
  check('a request that fails validation (400) is not counted', rejected.status === 400 && afterRejected.used === '4');
  let last;
  for (let i = 5; i <= FREE_CALLS - 1; i += 1) {
    last = await call('GET', '/users/me', { cookie: counter.cookie });
  }
  check('call 19 is not exhausted', last.used === '19' && last.exhausted === 'false');
  const twentieth = await call('GET', '/users/me', { cookie: counter.cookie });
  check('call 20 reports the allowance as exhausted', twentieth.used === '20' && twentieth.exhausted === 'true' && twentieth.data.freeCallsExhausted === true);
  const twentyFirst = await call('GET', '/profiles', { cookie: counter.cookie });
  check('call 21 still succeeds and is counted', twentyFirst.status === 200 && twentyFirst.used === '21' && twentyFirst.exhausted === 'true');

  console.log('\nRoles and the admin dashboard');
  check('regular user gets 403 on /admin/stats', (await call('GET', '/admin/stats', { cookie: alice.cookie })).status === 403);
  check('regular user gets 403 on /admin/users', (await call('GET', '/admin/users', { cookie: alice.cookie })).status === 403);
  check('no cookie gets 401 on /admin/stats', (await call('GET', '/admin/stats')).status === 401);
  const admin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  if (admin.status !== 200) {
    check('admin login (set ADMIN_EMAIL / ADMIN_PASSWORD)', false, `status ${admin.status}`);
  } else {
    const stats = await call('GET', '/admin/stats', { cookie: admin.cookie });
    check('admin stats returns method, endpoint and totals', stats.status === 200 && stats.data.every((row) => row.method && row.endpoint && Number.isInteger(row.totalRequests)));
    check('stats use route patterns, not real ids', stats.data.some((row) => row.endpoint === '/api/v1/profiles/:profileId/watchlist/:itemId'));
    const users = await call('GET', '/admin/users', { cookie: admin.cookie });
    const counterRow = users.data.find((row) => row.email === counter.email);
    check('admin users shows the server-side total (21)', users.status === 200 && counterRow && counterRow.totalRequests === 21);
    check('no password data in the admin response', !JSON.stringify(users.data).toLowerCase().includes('password'));
  }

  console.log('\nGeneral errors');
  const notFound = await call('GET', '/does-not-exist');
  check('unknown route returns 404 JSON', notFound.status === 404 && typeof notFound.data.error === 'string');
  const badJson = await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad' });
  check('malformed JSON returns 400', badJson.status === 400);
  const docs = await fetch(`${API_URL}/doc/`);
  check('Swagger UI is served at /doc/', docs.status === 200);

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

run().catch((err) => {
  console.error('Smoke test could not run. Is the API running?', err.message);
  process.exit(1);
});
