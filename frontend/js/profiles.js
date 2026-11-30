// Logic for profiles.html: pick, add, rename and remove profiles ("Who's watching?").
import { Page } from './page.js';
import { messages } from './messages.js';
import { ProfileSession } from './session.js';

const MAX_NAME_LENGTH = 30;
const MAX_TASTE_LENGTH = 300;
const MAX_GROUP_SIZE = 5;

class ProfilesPage extends Page {
  constructor() {
    super();
    this.emailSpan = document.getElementById('user-email');
    this.statusText = document.getElementById('status');
    this.profilesDiv = document.getElementById('profiles');
    this.addForm = document.getElementById('add-form');
    this.newNameInput = document.getElementById('new-name');
    this.pendingRemoveId = null; // the profile whose Remove button was clicked once
    this.selectedIds = new Set(); // profiles ticked for movie night
    this.movieNightButton = document.getElementById('movie-night-button');
    this.movieNightStatus = document.getElementById('movie-night-status');
    this.movieNightSummary = document.getElementById('movie-night-summary');
    this.movieNightMovies = document.getElementById('movie-night-movies');
  }

  init() {
    this.addForm.addEventListener('submit', (event) => this.addProfile(event));
    this.movieNightButton.addEventListener('click', () => this.findMovieNight());
    this.setUpLogoutButton();
    this.start();
  }

  // Shows a message above the profiles. type is 'error', 'success' or 'loading'.
  showStatus(text, type) {
    this.showMessage(this.statusText, text, type);
  }

  // Valid names are 1 to 30 characters once the spaces around them are removed.
  static isValidName(name) {
    return name.length >= 1 && name.length <= MAX_NAME_LENGTH;
  }

  // When the page opens: show the account's email and call count, then the profiles.
  async start() {
    this.showStatus(messages.loadingProfiles, 'loading');
    try {
      const me = await this.api.getMe();
      if (this.leaveIfLoggedOut(me)) {
        return;
      }
      if (me.data.role === 'admin') {
        this.goTo('admin.html');
        return;
      }
      this.emailSpan.textContent = me.data.email;
      this.renderUsage(me.usage);
      this.showStatus('', '');
      await this.loadProfiles();
    } catch (err) {
      this.showStatus(messages.networkError, 'error');
    }
  }

  async loadProfiles() {
    try {
      const result = await this.api.listProfiles();
      if (this.leaveIfLoggedOut(result)) {
        return;
      }
      this.renderUsage(result.usage);
      if (result.status !== 200) {
        this.showStatus(result.data.error, 'error');
        return;
      }

      // Forget ticks for profiles that no longer exist.
      const existingIds = new Set(result.data.map((profile) => profile.id));
      this.selectedIds = new Set([...this.selectedIds].filter((id) => existingIds.has(id)));

      this.profilesDiv.textContent = '';
      for (const profile of result.data) {
        this.profilesDiv.appendChild(this.makeProfileTile(profile));
      }
      if (result.data.length === 0) {
        const empty = document.createElement('p');
        empty.textContent = messages.noProfiles;
        this.profilesDiv.appendChild(empty);
      }
    } catch (err) {
      this.showStatus(messages.networkError, 'error');
    }
  }

  makeButton(text, onClick) {
    const button = document.createElement('button');
    button.textContent = text; // textContent keeps names from injecting HTML
    button.addEventListener('click', onClick);
    return button;
  }

  // Builds one profile tile: the name (click to watch as this profile), Rename and Remove.
  makeProfileTile(profile) {
    const tile = document.createElement('div');
    tile.className = 'profile-tile';

    const pickButton = this.makeButton(profile.name, () => {
      ProfileSession.set(profile);
      this.goTo('user.html');
    });
    pickButton.className = 'profile-pick';

    const renameButton = this.makeButton(messages.renameButton, () => this.startRename(tile, profile));
    const removeButton = this.makeButton(messages.removeButton, () => this.confirmRemove(removeButton, profile));

    const tastesButton = this.makeButton(messages.tastesButton, () => this.startTastes(tile, profile));

    // What this viewer likes and avoids (shown only if saved). textContent, never innerHTML.
    const tastes = document.createElement('small');
    tastes.textContent = [
      profile.likes && messages.likesLabel + profile.likes,
      profile.avoid && messages.avoidLabel + profile.avoid,
    ].filter(Boolean).join(' | ');

    tile.append(pickButton, tastes, this.makeMovieNightCheckbox(profile), tastesButton, renameButton, removeButton);
    return tile;
  }

  // A tick box that puts the profile in (or out of) the movie night group.
  makeMovieNightCheckbox(profile) {
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = this.selectedIds.has(profile.id);
    box.addEventListener('change', () => {
      if (box.checked) {
        this.selectedIds.add(profile.id);
      } else {
        this.selectedIds.delete(profile.id);
      }
    });
    label.append(box, ` ${messages.movieNightPick}`);
    return label;
  }

  // Replaces the tile contents with a small form for what the viewer likes and avoids.
  startTastes(tile, profile) {
    tile.textContent = '';
    const likesInput = document.createElement('input');
    likesInput.type = 'text';
    likesInput.maxLength = MAX_TASTE_LENGTH;
    likesInput.placeholder = messages.likesPlaceholder;
    likesInput.value = profile.likes;

    const avoidInput = document.createElement('input');
    avoidInput.type = 'text';
    avoidInput.maxLength = MAX_TASTE_LENGTH;
    avoidInput.placeholder = messages.avoidPlaceholder;
    avoidInput.value = profile.avoid;

    const saveButton = this.makeButton(messages.saveNameButton, async () => {
      const changes = { likes: likesInput.value.trim(), avoid: avoidInput.value.trim() };
      if (changes.likes.length > MAX_TASTE_LENGTH || changes.avoid.length > MAX_TASTE_LENGTH) {
        this.showStatus(messages.tastesTooLong, 'error');
        return;
      }
      await this.runAction(() => this.api.updateProfile(profile.id, changes), messages.tastesSaved);
    });
    const cancelButton = this.makeButton(messages.cancelButton, () => this.loadProfiles());

    tile.append(likesInput, avoidInput, saveButton, cancelButton);
    likesInput.focus();
  }

  // ----- Movie night -----

  async findMovieNight() {
    const profileIds = [...this.selectedIds];
    if (profileIds.length < 2 || profileIds.length > MAX_GROUP_SIZE) {
      this.showMessage(this.movieNightStatus, messages.pickProfiles, 'error');
      return;
    }

    this.movieNightButton.disabled = true;
    this.showMessage(this.movieNightStatus, messages.movieNightLoading, 'loading');
    try {
      const result = await this.api.getGroupRecommendations(profileIds);
      if (this.leaveIfLoggedOut(result)) {
        return;
      }
      this.renderUsage(result.usage);
      if (result.status === 200) {
        this.showMessage(this.movieNightStatus, '', '');
        this.showMovieNight(result.data);
      } else {
        this.showMessage(this.movieNightStatus, result.data.error, 'error');
      }
    } catch (err) {
      this.showMessage(this.movieNightStatus, messages.networkError, 'error');
    }
    this.movieNightButton.disabled = false;
  }

  // Shows how the group was combined (so everyone can see why), then the movies.
  showMovieNight(data) {
    this.movieNightSummary.textContent = '';
    this.movieNightMovies.textContent = '';

    const lines = data.members.map((member) => messages.groupMember(member.name, member.likedGenres, member.avoidedGenres));
    if (data.genres.length > 0) {
      lines.push(messages.groupGenres(data.genres));
    }
    if (data.vetoed.length > 0) {
      lines.push(messages.groupVetoed(data.vetoed));
    }
    for (const line of lines) {
      const paragraph = document.createElement('p');
      paragraph.textContent = line;
      this.movieNightSummary.appendChild(paragraph);
    }

    if (data.movies.length === 0) {
      this.showMessage(this.movieNightStatus, messages.noGroupMovies, 'error');
      return;
    }
    for (const movie of data.movies) {
      this.movieNightMovies.appendChild(this.makeMovieCard(movie));
    }
  }

  // Replaces the tile contents with a small rename form.
  startRename(tile, profile) {
    tile.textContent = '';
    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = MAX_NAME_LENGTH;
    input.value = profile.name;

    const saveButton = this.makeButton(messages.saveNameButton, async () => {
      const name = input.value.trim();
      if (!ProfilesPage.isValidName(name)) {
        this.showStatus(messages.profileNameRequired, 'error');
        return;
      }
      await this.runAction(() => this.api.renameProfile(profile.id, name), messages.profileRenamed);
    });
    const cancelButton = this.makeButton(messages.cancelButton, () => this.loadProfiles());

    tile.append(input, saveButton, cancelButton);
    input.focus();
  }

  // First click asks for confirmation (in the status line); the second click removes the profile.
  async confirmRemove(button, profile) {
    if (this.pendingRemoveId !== profile.id) {
      this.pendingRemoveId = profile.id;
      button.textContent = messages.confirmRemoveButton;
      this.showStatus(messages.confirmRemoveProfile(profile.name), 'error');
      return;
    }
    this.pendingRemoveId = null;
    await this.runAction(() => this.api.removeProfile(profile.id), messages.profileRemoved);
  }

  async addProfile(event) {
    event.preventDefault();
    const name = this.newNameInput.value.trim();
    if (!ProfilesPage.isValidName(name)) {
      this.showStatus(messages.profileNameRequired, 'error');
      return;
    }
    await this.runAction(() => this.api.createProfile(name), messages.profileAdded);
    this.newNameInput.value = '';
  }

  // Runs a request, shows its message (successText on success), then refreshes the list.
  async runAction(action, successText) {
    this.showStatus(messages.working, 'loading');
    try {
      const result = await action();
      if (this.leaveIfLoggedOut(result)) {
        return;
      }
      this.renderUsage(result.usage);
      if (result.status >= 200 && result.status < 300) {
        this.showStatus(successText, 'success');
      } else {
        this.showStatus(result.data.error, 'error');
      }
    } catch (err) {
      this.showStatus(messages.networkError, 'error');
    }
    await this.loadProfiles();
  }

  // Also forgets the chosen profile when logging out.
  async logout() {
    ProfileSession.clear();
    await super.logout();
  }
}

new ProfilesPage().init();
