// Base class for the three pages (login, user, admin). Holds what they all share.
import { ApiClient } from './api.js';
import { messages } from './messages.js';

export class Page {
  constructor() {
    this.api = new ApiClient();
  }

  // Shows text in a message element. type picks the look: 'error', 'success', 'loading'
  // (adds a spinner while a request is running), or '' for plain.
  showMessage(element, text, type) {
    element.textContent = text;
    element.className = type ? `message ${type}` : 'message';
  }

  goTo(pageFile) {
    window.location.href = pageFile;
  }

  // Shows the API call counter and, once the free calls are used up, the warning.
  // usage is { used, limit, exhausted } from the server, or null to leave things as they are.
  // Pages that have no #api-calls / #free-call-warning element simply skip this.
  renderUsage(usage) {
    const counter = document.getElementById('api-calls');
    const warning = document.getElementById('free-call-warning');
    if (!usage || !counter || !warning) {
      return;
    }
    counter.textContent = messages.freeCallsUsed(usage.used, usage.limit);
    warning.textContent = usage.exhausted ? messages.freeCallsExhausted(usage.limit) : '';
    warning.hidden = !usage.exhausted;
  }

  // Builds one movie card (poster, title, overview). textContent is used so movie text can't inject HTML.
  makeMovieCard(movie) {
    const card = document.createElement('div');
    card.className = 'movie-card';

    if (movie.poster) {
      const image = document.createElement('img');
      image.src = movie.poster;
      image.alt = movie.title;
      card.appendChild(image);
    } else {
      const placeholder = document.createElement('div');
      placeholder.className = 'no-poster';
      placeholder.textContent = messages.noPoster;
      card.appendChild(placeholder);
    }

    const title = document.createElement('strong');
    title.textContent = `${movie.title} (${movie.year})`;
    card.appendChild(title);

    const overview = document.createElement('p');
    overview.textContent = movie.overview;
    card.appendChild(overview);

    return card;
  }

  // 401 means the login is gone: go back to the login page. Returns true when the page is leaving.
  leaveIfLoggedOut(result) {
    if (result.status === 401) {
      this.goTo('index.html');
      return true;
    }
    return false;
  }

  // Makes the "Log out" button work (used on the user and admin pages).
  setUpLogoutButton() {
    document.getElementById('logout-button').addEventListener('click', () => this.logout());
  }

  async logout() {
    try {
      await this.api.logout();
    } catch (err) {
      // Even if this fails, send the user back to the login page.
    }
    this.goTo('index.html');
  }
}
