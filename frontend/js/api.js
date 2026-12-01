// All calls to the backend live here.
import { messages } from './messages.js';

// Put your deployed backend URL here (ending in /api/v1).
const PRODUCTION_API_URL = 'https://watchtogether-api-n4lb.onrender.com/api/v1';
const LOCAL_API_URL = 'http://localhost:4537/api/v1';

export class ApiClient {
  constructor() {
    // Uses the local backend when the page itself is opened from localhost.
    const isLocal = ['localhost', '127.0.0.1'].includes(window.location.hostname);
    this.baseUrl = isLocal ? LOCAL_API_URL : PRODUCTION_API_URL;
  }

  // Sends a request and returns { status, data, usage }. Never throws on HTTP errors.
  // credentials: 'include' makes the browser send the login cookie.
  async request(method, path, body) {
    const options = {
      method: method,
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
    };
    if (body) {
      options.body = JSON.stringify(body);
    }

    const response = await fetch(this.baseUrl + path, options);
    const usage = ApiClient.readUsage(response);

    // 204 has no body. A body that is not JSON (e.g. a gateway error page) becomes a readable error.
    if (response.status === 204) {
      return { status: 204, data: null, usage };
    }
    try {
      return { status: response.status, data: await response.json(), usage };
    } catch (err) {
      return { status: response.status, data: { error: messages.unexpectedResponse }, usage };
    }
  }

  // Reads the free-call counters the server sends on every counted response.
  // Returns null when the response has none (register, login, logout, or a request that was not counted).
  static readUsage(response) {
    const used = response.headers.get('X-Api-Calls-Used');
    if (used === null) {
      return null;
    }
    return {
      used: Number(used),
      limit: Number(response.headers.get('X-Free-Calls-Limit')),
      exhausted: response.headers.get('X-Free-Calls-Exhausted') === 'true',
    };
  }

  register(email, password) {
    return this.request('POST', '/auth/register', { email, password });
  }

  login(email, password) {
    return this.request('POST', '/auth/login', { email, password });
  }

  logout() {
    return this.request('POST', '/auth/logout');
  }

  getMe() {
    return this.request('GET', '/users/me');
  }

  getAllUsers() {
    return this.request('GET', '/admin/users');
  }

  getRecommendations(likes, avoid) {
    return this.request('POST', '/recommendations', { likes, avoid });
  }

  // Movie night: one search for several of the account's profiles.
  getGroupRecommendations(profileIds) {
    return this.request('POST', '/recommendations/group', { profileIds });
  }

  getModelFile() {
    return this.request('GET', '/admin/model');
  }

  getEndpointStats() {
    return this.request('GET', '/admin/stats');
  }

  listProfiles() {
    return this.request('GET', '/profiles');
  }

  createProfile(name) {
    return this.request('POST', '/profiles', { name });
  }

  renameProfile(profileId, name) {
    return this.request('PATCH', `/profiles/${profileId}`, { name });
  }

  // changes can hold name, likes and avoid.
  updateProfile(profileId, changes) {
    return this.request('PATCH', `/profiles/${profileId}`, changes);
  }

  removeProfile(profileId) {
    return this.request('DELETE', `/profiles/${profileId}`);
  }

  listWatchlist(profileId) {
    return this.request('GET', `/profiles/${profileId}/watchlist`);
  }

  addToWatchlist(profileId, movie) {
    return this.request('POST', `/profiles/${profileId}/watchlist`, movie);
  }

  updateWatchlistItem(profileId, itemId, changes) {
    return this.request('PATCH', `/profiles/${profileId}/watchlist/${itemId}`, changes);
  }

  removeFromWatchlist(profileId, itemId) {
    return this.request('DELETE', `/profiles/${profileId}/watchlist/${itemId}`);
  }
}
