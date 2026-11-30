-- Run this to create the tables. Safe to re-run: existing tables and data are kept.

-- An account. One account can have several profiles (like Netflix).
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One row per counted API request. Counts are per account (the JWT identifies the account).
CREATE TABLE IF NOT EXISTS api_usage (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  method TEXT NOT NULL,
  endpoint TEXT NOT NULL, -- route pattern, e.g. /api/v1/profiles/:profileId/watchlist/:itemId
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Milestone 1 stored endpoints without the version prefix. Bring those rows in line (runs once, then matches nothing).
UPDATE api_usage SET endpoint = '/api/v1' || endpoint WHERE endpoint NOT LIKE '/api/v1/%';

CREATE INDEX IF NOT EXISTS api_usage_user_id_idx ON api_usage (user_id);
CREATE INDEX IF NOT EXISTS api_usage_endpoint_idx ON api_usage (method, endpoint);

-- A viewer inside an account. Deleting the account deletes its profiles.
CREATE TABLE IF NOT EXISTS profiles (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 30),
  likes TEXT NOT NULL DEFAULT '' CHECK (char_length(likes) <= 300), -- what this viewer likes (for movie night)
  avoid TEXT NOT NULL DEFAULT '' CHECK (char_length(avoid) <= 300), -- what this viewer wants to avoid
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Databases created before movie night have a profiles table without the two taste columns.
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS likes TEXT NOT NULL DEFAULT '' CHECK (char_length(likes) <= 300);
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS avoid TEXT NOT NULL DEFAULT '' CHECK (char_length(avoid) <= 300);

-- Profile names are unique within an account, ignoring upper/lower case.
CREATE UNIQUE INDEX IF NOT EXISTS profiles_user_name_idx ON profiles (user_id, LOWER(name));

-- A movie saved by a profile. Deleting the profile deletes its list.
CREATE TABLE IF NOT EXISTS watchlist_items (
  id SERIAL PRIMARY KEY,
  profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  tmdb_id INTEGER NOT NULL,
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  year TEXT NOT NULL DEFAULT '',
  poster TEXT,
  status TEXT NOT NULL DEFAULT 'to_watch' CHECK (status IN ('to_watch', 'watched')),
  rating INTEGER CHECK (rating BETWEEN 1 AND 5),
  notes TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (profile_id, tmdb_id)
);
