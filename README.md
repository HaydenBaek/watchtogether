# WatchTogether

An AI-powered movie finder with Netflix-style profiles. One **account** has several **profiles**, and each profile keeps its own **watchlist** and its own taste (what the viewer likes and wants to avoid). A self-hosted Hugging Face model reads what you feel like watching and picks genres; TMDB supplies matching movies.

**Movie night:** tick 2 to 5 profiles and the app finds movies for the whole group. The AI reads each person's saved taste, **anyone's "avoid" vetoes a genre for everyone**, and the genres liked by the most people are searched first.

- `backend/` – Express + PostgreSQL REST API (see [backend/README.md](backend/README.md))
- `frontend/` – plain HTML/CSS/JS client on a separate origin (see [frontend/README.md](frontend/README.md))
- `render.yaml` – Render Blueprint that deploys the API, client and database

## Links (fill in before submitting)

| What | URL |
|---|---|
| Client (login / register) | `https://watchtogether-client.onrender.com` |
| API documentation (Swagger UI) | `https://watchtogether-api-n4lb.onrender.com/doc/` |
| API base URL | `https://watchtogether-api-n4lb.onrender.com/api/v1` |

Demo accounts (created by `npm run seed`): `john@john.com` / `123` (user) and `admin@admin.com` / `111` (administrator).

The free Render plan sleeps after 15 minutes without traffic. Open `/api/v1/health` a minute before a demo.

## Team (fill in)

| Member | Responsibilities and contributions |
|---|---|
| _Name_ | _…_ |

Team number: _…_

## Architecture

The backend is split into small classes that receive what they need (dependency injection): `App` is built from a `Database`, an `Auth`, a `GenreClassifier` and a `TmdbClient`, and each route group (`AuthRoutes`, `UserRoutes`, `ProfileRoutes`, `WatchlistRoutes`, `RecommendationRoutes`, `AdminRoutes`) gets only the objects it uses. All SQL lives in `Database`. The client is organised the same way (`Page` base class, `ApiClient`).

```mermaid
flowchart LR
  subgraph Browser
    C[Client app<br/>HTML / CSS / JS modules<br/>origin A]
  end
  subgraph API["API server (Node + Express) — origin B"]
    MW[Middleware<br/>CORS, helmet, rate limit,<br/>Auth guards, ProfileGuard,<br/>UsageTracker]
    R[Routes<br/>auth, users, profiles,<br/>watchlist, recommendations, admin]
    DOC[Swagger UI /doc/]
    AI[Local model<br/>ONNX, deberta-v3-xsmall<br/>zero-shot genres]
  end
  DB[(PostgreSQL<br/>users, profiles,<br/>watchlist_items, api_usage)]
  TMDB[TMDB API<br/>movie data]

  C -- "HTTPS + JSON<br/>HttpOnly JWT cookie" --> MW
  MW --> R
  R -- "parameterised SQL" --> DB
  R -- "text → genres" --> AI
  R -- "genres → movies" --> TMDB
```

The client and API are different origins, so CORS allows only the client origin with credentials, and the cookie is `HttpOnly; Secure; SameSite=None` in production.

## Database (ERD)

```mermaid
erDiagram
  users ||--o{ profiles : "has up to 5"
  profiles ||--o{ watchlist_items : "saves"
  users ||--o{ api_usage : "makes counted calls"

  users {
    int id PK
    text email UK
    text password_hash
    text role "user | admin"
    timestamptz created_at
  }
  profiles {
    int id PK
    int user_id FK
    text name "unique per account"
    text likes "what the viewer likes"
    text avoid "what the viewer avoids"
    timestamptz created_at
  }
  watchlist_items {
    int id PK
    int profile_id FK
    int tmdb_id "unique per profile"
    text title
    text year
    text poster
    text status "to_watch | watched"
    int rating "1-5 or null"
    text notes
    timestamptz created_at
  }
  api_usage {
    int id PK
    int user_id FK
    text method
    text endpoint "route pattern"
    timestamptz created_at
  }
```

Deleting an account deletes its profiles and usage rows; deleting a profile deletes its watchlist (`ON DELETE CASCADE`). Usage is counted **per account**, because the JWT identifies the account.

## API (version `v1`)

Interactive documentation with request bodies, example responses and status codes: **`/doc/`** on the API server.

| Method | Endpoint | Purpose | Access |
|---|---|---|---|
| POST | `/api/v1/auth/register` | Create an account | public |
| POST | `/api/v1/auth/login` | Log in, sets the JWT cookie | public |
| POST | `/api/v1/auth/logout` | Clear the cookie | public |
| GET | `/api/v1/users/me` | My account and API consumption | user |
| GET | `/api/v1/profiles` | List my profiles | user |
| POST | `/api/v1/profiles` | Create a profile | user |
| PATCH | `/api/v1/profiles/:profileId` | Rename a profile, save its likes / avoid | owner |
| DELETE | `/api/v1/profiles/:profileId` | Delete a profile and its watchlist | owner |
| GET | `/api/v1/profiles/:profileId/watchlist` | List saved movies | owner |
| POST | `/api/v1/profiles/:profileId/watchlist` | Save a movie | owner |
| PATCH | `/api/v1/profiles/:profileId/watchlist/:itemId` | Update status, rating, notes | owner |
| DELETE | `/api/v1/profiles/:profileId/watchlist/:itemId` | Remove a saved movie | owner |
| POST | `/api/v1/recommendations` | **AI**: text → genres → movies | user |
| POST | `/api/v1/recommendations/group` | **AI movie night**: 2 to 5 profiles → combined genres → movies | owner |
| GET | `/api/v1/admin/stats` | Requests per endpoint (Table A) | admin |
| GET | `/api/v1/admin/users` | Requests per account (Table B) | admin |
| GET | `/api/v1/admin/model` | Where the self-hosted AI model file is on the server (path, size) | admin |
| GET | `/api/v1/health` | Uptime check | public |

Sample requests (after logging in, `-c`/`-b` keep the cookie):

```bash
curl -c jar -X POST https://watchtogether-api-n4lb.onrender.com/api/v1/auth/login \
  -H 'Content-Type: application/json' -d '{"email":"john@john.com","password":"123"}'

curl -b jar -X POST https://watchtogether-api-n4lb.onrender.com/api/v1/recommendations \
  -H 'Content-Type: application/json' -d '{"likes":"a funny space adventure","avoid":"scary stuff"}'

curl -b jar -X POST https://watchtogether-api-n4lb.onrender.com/api/v1/recommendations/group \
  -H 'Content-Type: application/json' -d '{"profileIds":[1,2]}'

curl -b jar -X POST https://watchtogether-api-n4lb.onrender.com/api/v1/profiles/1/watchlist \
  -H 'Content-Type: application/json' -d '{"tmdbId":603,"title":"The Matrix","year":"1999"}'
```

## How the free-call allowance works

A request to a functional endpoint is counted by the server (`middleware/usage.js`, the `UsageTracker` class) and stored in `api_usage` once it has passed login and input validation, so replies like 400, 401, 403 and 404 are not counted. Never counted: register, login, logout, health, `/doc/` and CORS preflight. The count comes back in the `X-Api-Calls-Used`, `X-Free-Calls-Limit` and `X-Free-Calls-Exhausted` headers. Once an account has used 20 calls the flag is `true`, the client shows a warning, and **requests still succeed**.

`GET /users/me` is a functional endpoint, so it counts. The client calls it once per page load, and login returns the role in its response so no extra call is needed.

## Security summary

| Requirement | How it is met |
|---|---|
| Passwords | bcrypt (10 rounds), 8–72 characters, never returned by any endpoint |
| Tokens | HS256 JWT, 1 hour expiry, algorithm pinned on verify, secret from the `JWT_SECRET` environment variable (server refuses to start without it), HttpOnly cookie, cleared on logout |
| Authorization | `Auth.requireAuth` re-reads the account and role from the database on every request; `requireAdmin` guards admin routes; profile ownership is checked in SQL (`user_id = token account`) and other accounts' profiles return 404 |
| SQL injection | Every query is parameterised; the only dynamic SQL is the column list of the watchlist PATCH, which comes from a fixed whitelist |
| Mass assignment | Bodies are never spread into SQL; only whitelisted fields are read (role is always `user` on register; PATCH only changes name, or status/rating/notes) |
| Excessive data exposure | Responses select explicit columns; admin tables show counts only, never profile contents or tokens |
| XSS | The client renders all server data with `textContent`; poster URLs must start with `https://image.tmdb.org/t/p/`; helmet sets security headers |
| Input validation | Server-side for every field; the client checks too, but the server never trusts it |
| CORS | Only `CLIENT_ORIGIN`, with credentials; the free-call headers are exposed to the browser |
| Brute force | Login and register are rate limited per IP |
| AI output is untrusted | The model can only pick labels from a fixed list of 14 genres. Those labels are mapped to TMDB genre ids by the server. The model cannot propose commands, SQL or data changes, and nothing it returns can authorize an action. For movie night the server, not the model, decides which profiles may be used (each must belong to the caller) and how people's tastes are combined (`services/groupTaste.js`); profile taste text is only ever fed to the classifier, never run or stored as code |
| HTTPS | Provided by Render in production |

## Verification

Two layers of tests, both in `backend/`:

- `npm test` (34 tests, also run by GitHub Actions on every pull request) runs the real app with fakes for the database, AI model and TMDB, so it needs no `.env` or Postgres.
- With the API and database running, `npm run smoke` runs 67 end-to-end checks against the real thing: valid and invalid input for every endpoint, CRUD persistence, cross-account access (404), admin-only access (403), expired and forged tokens (401), mass assignment, CORS preflight not counted, and the 20-call behaviour (call 20 flags exhaustion, call 21 still succeeds). Use the output of both as testing evidence in the report.

## Use of AI tools and external resources (disclosure)

- **ChatGPT** was used for earlier work on this project and for drafting the Milestone 2 requirements document.
- **Claude Code (Anthropic)** assisted with the Milestone 2 implementation: profiles and watchlist routes, usage tracking, admin statistics, OpenAPI documentation, client pages, the smoke test and this documentation, built on top of the class-based refactor and tests that Davi Vargas contributed. All of it was reviewed, run and tested before committing.
- **Model:** [MoritzLaurer/deberta-v3-xsmall-zeroshot-v1.1-all-33](https://huggingface.co/MoritzLaurer/deberta-v3-xsmall-zeroshot-v1.1-all-33) from Hugging Face, run locally through `@huggingface/transformers` (ONNX, 8-bit quantized).
- **Movie data:** The Movie Database (TMDB) API. This product uses the TMDB API but is not endorsed or certified by TMDB.
- **Libraries:** express, cors, helmet, express-rate-limit, cookie-parser, jsonwebtoken, bcrypt, pg, dotenv, swagger-ui-express, yaml.
- **Hosting:** Render (API, static client, PostgreSQL).

Every team member is expected to be able to explain and debug all of the above.
