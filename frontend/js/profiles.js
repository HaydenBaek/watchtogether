// Logic for profiles.html: pick, add, rename and remove profiles ("Who's watching?").
import { Page } from './page.js';
import { messages } from './messages.js';
import { ProfileSession } from './session.js';

const MAX_NAME_LENGTH = 30;

class ProfilesPage extends Page {
  constructor() {
    super();
    this.emailSpan = document.getElementById('user-email');
    this.statusText = document.getElementById('status');
    this.profilesDiv = document.getElementById('profiles');
    this.addForm = document.getElementById('add-form');
    this.newNameInput = document.getElementById('new-name');
    this.pendingRemoveId = null; // the profile whose Remove button was clicked once
  }

  init() {
    this.addForm.addEventListener('submit', (event) => this.addProfile(event));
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

    tile.append(pickButton, renameButton, removeButton);
    return tile;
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
