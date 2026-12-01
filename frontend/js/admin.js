// Logic for admin.html: two tables built from server-side data (nothing is hardcoded here).
import { Page } from './page.js';
import { messages } from './messages.js';

class AdminPage extends Page {
  constructor() {
    super();
    this.statusText = document.getElementById('status');
  }

  init() {
    this.setUpLogoutButton();
    this.loadDashboard();
  }

  async loadDashboard() {
    this.showMessage(this.statusText, messages.loadingAdmin, 'loading');
    try {
      const [stats, users, model] = await Promise.all([
        this.api.getEndpointStats(), this.api.getAllUsers(), this.api.getModelFile(),
      ]);
      if (!this.replyIsUsable(stats) || !this.replyIsUsable(users) || !this.replyIsUsable(model)) {
        return;
      }

      this.showMessage(this.statusText, '', '');
      // Table A: requests served per endpoint.
      this.fillTable(
        'stats-table',
        'stats-body',
        stats.data,
        (stat) => [stat.method, stat.endpoint, stat.totalRequests],
        messages.statsTableEmpty
      );
      // Table B: requests per account.
      this.fillTable(
        'users-table',
        'users-body',
        users.data,
        (user) => [user.id, user.email, user.role, user.profileCount, user.totalRequests],
        messages.usersTableEmpty
      );
      // Proof that the AI model is a file on the server's own disk.
      const modelInfo = document.getElementById('model-info');
      const { exists, file, sizeMB } = model.data;
      this.showMessage(modelInfo, exists ? messages.modelFound(file, sizeMB) : messages.modelMissing(file), exists ? 'success' : 'error');
    } catch (err) {
      this.showMessage(this.statusText, messages.networkError, 'error');
    }
  }

  // Returns true if the reply has data to show; otherwise shows why not (or leaves the page).
  replyIsUsable(result) {
    if (this.leaveIfLoggedOut(result)) {
      return false;
    }
    // The server decides who is an admin. 403 means "logged in but not admin".
    if (result.status === 403) {
      this.showMessage(this.statusText, messages.notAdmin, 'error');
      return false;
    }
    if (result.status !== 200) {
      this.showMessage(this.statusText, result.data.error, 'error');
      return false;
    }
    return true;
  }

  // Fills a table body with one row per item. toCells turns an item into its cell values.
  // textContent keeps the data safe from HTML injection.
  fillTable(tableId, bodyId, items, toCells, emptyText) {
    const table = document.getElementById(tableId);
    const body = document.getElementById(bodyId);
    body.textContent = '';

    for (const item of items) {
      const row = document.createElement('tr');
      for (const value of toCells(item)) {
        const cell = document.createElement('td');
        cell.textContent = value;
        row.appendChild(cell);
      }
      body.appendChild(row);
    }

    if (items.length === 0) {
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = table.querySelectorAll('th').length;
      cell.textContent = emptyText;
      row.appendChild(cell);
      body.appendChild(row);
    }
    table.hidden = false;
  }
}

new AdminPage().init();
