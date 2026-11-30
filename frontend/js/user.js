// Logic for user.html: find movies with the AI, and manage the active profile's watchlist.
import { Page } from './page.js';
import { messages } from './messages.js';
import { ProfileSession } from './session.js';

class UserPage extends Page {
  constructor() {
    super();
    this.profile = ProfileSession.get();
    this.emailSpan = document.getElementById('user-email');
    this.profileHeading = document.getElementById('profile-heading');
    this.likesBox = document.getElementById('likes');
    this.avoidBox = document.getElementById('avoid');
    this.findButton = document.getElementById('find-button');
    this.statusText = document.getElementById('status');
    this.genresText = document.getElementById('genres');
    this.moviesDiv = document.getElementById('movies');
    this.watchlistDiv = document.getElementById('watchlist');
    this.watchlistStatus = document.getElementById('watchlist-status');

    this.savedTmdbIds = new Set(); // movies already on the watchlist, so their Save buttons can be turned off
    this.lastMovies = []; // the latest search results, redrawn when the watchlist changes
  }

  init() {
    // No profile chosen (e.g. the page was opened directly): go and pick one.
    if (!this.profile) {
      this.goTo('profiles.html');
      return;
    }
    document.getElementById('attribution').textContent = messages.tmdbAttribution;
    this.findButton.addEventListener('click', () => this.findMovies());
    document.getElementById('switch-button').addEventListener('click', () => {
      ProfileSession.clear();
      this.goTo('profiles.html');
    });
    this.setUpLogoutButton();
    this.start();
  }

  // When the page opens, check who is logged in, then load this profile's watchlist.
  async start() {
    this.profileHeading.textContent = messages.watchingAs + this.profile.name;
    this.showMessage(this.watchlistStatus, messages.loadingWatchlist, 'loading');
    try {
      const me = await this.api.getMe();
      if (this.leaveIfLoggedOut(me)) {
        return;
      }
      this.emailSpan.textContent = me.data.email;
      this.renderUsage(me.usage);
      await this.loadWatchlist();
    } catch (err) {
      this.showMessage(this.watchlistStatus, messages.networkError, 'error');
    }
  }

  // ----- Finding movies -----

  async findMovies() {
    const likes = this.likesBox.value.trim();
    if (likes === '') {
      this.showMessage(this.statusText, messages.needLikes, 'error');
      return;
    }

    this.findButton.disabled = true;
    this.showMessage(this.statusText, messages.loading, 'loading');
    try {
      const result = await this.api.getRecommendations(likes, this.avoidBox.value.trim());
      if (this.leaveIfLoggedOut(result)) {
        return;
      }
      this.renderUsage(result.usage);
      if (result.status === 200) {
        this.showMessage(this.statusText, '', '');
        this.showResults(result.data);
      } else {
        this.showMessage(this.statusText, result.data.error, 'error');
      }
    } catch (err) {
      this.showMessage(this.statusText, messages.networkError, 'error');
    }
    this.findButton.disabled = false;
  }

  // Shows the genres and movies from the server.
  showResults(data) {
    this.lastMovies = data.movies;
    this.drawMovies();

    if (data.movies.length === 0) {
      this.showMessage(this.statusText, messages.noMovies, 'error');
      this.genresText.textContent = '';
      return;
    }
    this.genresText.textContent = messages.genresLabel + data.genres.join(', ');
  }

  drawMovies() {
    this.moviesDiv.textContent = ''; // clear old cards
    for (const movie of this.lastMovies) {
      this.moviesDiv.appendChild(this.makeMovieCard(movie));
    }
  }

  // Builds one movie card with a Save button. textContent is used so movie text can't inject HTML.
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

    const saveButton = document.createElement('button');
    const alreadySaved = this.savedTmdbIds.has(movie.id);
    saveButton.textContent = alreadySaved ? messages.savedLabel : messages.saveButton;
    saveButton.disabled = alreadySaved;
    saveButton.addEventListener('click', () => this.saveMovie(movie, saveButton));
    card.appendChild(saveButton);

    return card;
  }

  // ----- Watchlist -----

  async saveMovie(movie, button) {
    button.disabled = true;
    try {
      const result = await this.api.addToWatchlist(this.profile.id, {
        tmdbId: movie.id,
        title: movie.title,
        year: movie.year,
        poster: movie.poster,
      });
      if (this.leaveIfLoggedOut(result)) {
        return;
      }
      this.renderUsage(result.usage);
      if (result.status === 201) {
        this.showMessage(this.watchlistStatus, messages.watchlistAdded, 'success');
        await this.loadWatchlist();
      } else {
        this.showMessage(this.watchlistStatus, result.data.error, 'error');
        button.disabled = false;
      }
    } catch (err) {
      this.showMessage(this.watchlistStatus, messages.networkError, 'error');
      button.disabled = false;
    }
  }

  async loadWatchlist() {
    try {
      const result = await this.api.listWatchlist(this.profile.id);
      if (this.leaveIfLoggedOut(result)) {
        return;
      }
      this.renderUsage(result.usage);
      // 404 here means the profile was removed (or is not ours): go back and pick another.
      if (result.status === 404) {
        ProfileSession.clear();
        this.goTo('profiles.html');
        return;
      }
      if (result.status !== 200) {
        this.showMessage(this.watchlistStatus, result.data.error, 'error');
        return;
      }

      this.savedTmdbIds = new Set(result.data.map((item) => item.tmdbId));
      this.watchlistDiv.textContent = '';
      for (const item of result.data) {
        this.watchlistDiv.appendChild(this.makeWatchlistRow(item));
      }
      if (result.data.length === 0) {
        this.showMessage(this.watchlistStatus, messages.watchlistEmpty, '');
      } else if (this.watchlistStatus.textContent === messages.loadingWatchlist) {
        this.showMessage(this.watchlistStatus, '', '');
      }
      this.drawMovies(); // refresh the Save buttons on the search results
    } catch (err) {
      this.showMessage(this.watchlistStatus, messages.networkError, 'error');
    }
  }

  // Makes a <select> from [value, label] pairs, with `selected` chosen.
  static makeSelect(options, selected) {
    const select = document.createElement('select');
    for (const [value, label] of options) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      option.selected = String(value) === String(selected);
      select.appendChild(option);
    }
    return select;
  }

  // Builds one watchlist row with editable status, rating and notes, plus Update and Remove.
  makeWatchlistRow(item) {
    const row = document.createElement('div');
    row.className = 'watchlist-row';

    const title = document.createElement('strong');
    title.textContent = item.year ? `${item.title} (${item.year})` : item.title;

    const statusSelect = UserPage.makeSelect(
      [['to_watch', messages.statusToWatch], ['watched', messages.statusWatched]],
      item.status
    );
    const ratingSelect = UserPage.makeSelect(
      [['', messages.noRating], [1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5']],
      item.rating ?? ''
    );
    const notesInput = document.createElement('input');
    notesInput.type = 'text';
    notesInput.maxLength = 500;
    notesInput.placeholder = messages.notesPlaceholder;
    notesInput.value = item.notes;

    const updateButton = document.createElement('button');
    updateButton.textContent = messages.updateButton;
    updateButton.addEventListener('click', () => {
      const changes = {
        status: statusSelect.value,
        rating: ratingSelect.value === '' ? null : Number(ratingSelect.value),
        notes: notesInput.value,
      };
      this.runWatchlistAction(() => this.api.updateWatchlistItem(this.profile.id, item.id, changes), messages.watchlistUpdated);
    });

    const removeButton = document.createElement('button');
    removeButton.textContent = messages.removeButton;
    removeButton.addEventListener('click', () => {
      this.runWatchlistAction(() => this.api.removeFromWatchlist(this.profile.id, item.id), messages.watchlistRemoved);
    });

    row.append(title, statusSelect, ratingSelect, notesInput, updateButton, removeButton);
    return row;
  }

  // Runs an update or remove, shows the result, then reloads the list.
  async runWatchlistAction(action, successText) {
    this.showMessage(this.watchlistStatus, messages.working, 'loading');
    try {
      const result = await action();
      if (this.leaveIfLoggedOut(result)) {
        return;
      }
      this.renderUsage(result.usage);
      if (result.status >= 200 && result.status < 300) {
        this.showMessage(this.watchlistStatus, successText, 'success');
      } else {
        this.showMessage(this.watchlistStatus, result.data.error, 'error');
      }
    } catch (err) {
      this.showMessage(this.watchlistStatus, messages.networkError, 'error');
    }
    await this.loadWatchlist();
  }

  // Also forgets the chosen profile when logging out.
  async logout() {
    ProfileSession.clear();
    await super.logout();
  }
}

new UserPage().init();
