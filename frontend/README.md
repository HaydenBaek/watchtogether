# WatchTogether – Frontend

Plain HTML, CSS and JavaScript (ES modules). No build step.

## Pages
- `index.html` – register and login (input is checked in the browser before it is sent; the server checks again)
- `profiles.html` – "Who's watching?": choose, add, rename or remove profiles, save what each profile likes and avoids (**Tastes**), and run **Movie night** for 2 to 5 ticked profiles; shows API calls used and the free-call warning
- `user.html` – the active profile's AI movie finder and watchlist (save, update status/rating/notes, remove)
- `admin.html` – admins only: Table A (requests per endpoint) and Table B (requests per account), both built from server data

Each page is a class that extends `Page` (`js/page.js`), which holds the shared message, usage-warning and logout code. `js/api.js` (`ApiClient`) makes every backend call, `js/session.js` remembers the chosen profile in `sessionStorage`, and all user-facing text is in `js/messages.js`.

## Configuration
Everything that talks to the backend is in `js/api.js`:
- `LOCAL_API_URL` – used when the page is opened from `localhost` (default `http://localhost:4537/api/v1`)
- `PRODUCTION_API_URL` – used everywhere else. Set it to your deployed backend URL, ending in `/api/v1`.

The backend's `CLIENT_ORIGIN` must be this frontend's exact origin (for example `http://localhost:5500` or `https://watchtogether-client.onrender.com`), otherwise CORS blocks the requests.

## Run locally
Start the backend first (see `backend/README.md`). Then, from the repo root, serve this folder on port 5500:
```
npx serve frontend -l 5500
```
or `python -m http.server 5500` from inside `frontend`, or VS Code "Live Server" on port 5500.

Open `http://localhost:5500` (use `localhost`, not `127.0.0.1`, so the login cookie is sent).

The API's own documentation is at `<api-url>/doc/`.

Demo accounts: `john@john.com` / `123` (user), `admin@admin.com` / `111` (admin).

## Deploy
Upload this folder as a static site on a different origin from the backend (the `render.yaml` Blueprint in the repo root does this on Render).
