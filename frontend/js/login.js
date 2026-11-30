// Handles the register and login forms on index.html.
import { Page } from './page.js';
import { messages } from './messages.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 72;

class LoginPage extends Page {
  constructor() {
    super();
    this.registerForm = document.getElementById('register-form');
    this.registerMessage = document.getElementById('register-message');
    this.loginForm = document.getElementById('login-form');
    this.loginMessage = document.getElementById('login-message');
  }

  init() {
    this.registerForm.addEventListener('submit', (event) => this.register(event));
    this.loginForm.addEventListener('submit', (event) => this.login(event));
  }

  async register(event) {
    event.preventDefault(); // stop the page from reloading
    try {
      const email = document.getElementById('register-email').value.trim();
      const password = document.getElementById('register-password').value;

      // Check the input here first so obvious mistakes don't need a round trip. The server checks again.
      if (!EMAIL_PATTERN.test(email)) {
        this.showMessage(this.registerMessage, messages.invalidEmail, 'error');
        return;
      }
      if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
        this.showMessage(this.registerMessage, messages.passwordLength, 'error');
        return;
      }

      const result = await this.api.register(email, password);
      if (result.status === 201) {
        this.showMessage(this.registerMessage, messages.registerSuccess, 'success');
        this.registerForm.reset();
      } else {
        this.showMessage(this.registerMessage, result.data.error, 'error');
      }
    } catch (err) {
      this.showMessage(this.registerMessage, messages.networkError, 'error');
    }
  }

  async login(event) {
    event.preventDefault();
    try {
      const email = document.getElementById('login-email').value.trim();
      const password = document.getElementById('login-password').value;
      if (!EMAIL_PATTERN.test(email)) {
        this.showMessage(this.loginMessage, messages.invalidEmail, 'error');
        return;
      }
      if (password === '') {
        this.showMessage(this.loginMessage, messages.passwordRequired, 'error');
        return;
      }

      this.showMessage(this.loginMessage, messages.loggingIn, 'loading');
      const loginResult = await this.api.login(email, password);
      if (loginResult.status !== 200) {
        this.showMessage(this.loginMessage, loginResult.data.error, 'error');
        return;
      }

      // The login reply includes the role, so no extra API call is needed. Users pick a profile first.
      this.goTo(loginResult.data.role === 'admin' ? 'admin.html' : 'profiles.html');
    } catch (err) {
      this.showMessage(this.loginMessage, messages.networkError, 'error');
    }
  }
}

new LoginPage().init();
