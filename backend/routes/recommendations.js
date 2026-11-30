// Turns "what I feel like watching" text into 5 movies, for one person or for a movie night group.
import express from 'express';
import { config } from '../config.js';
import { messages } from '../messages.js';
import { GenreClassifier } from '../services/aiModel.js';
import { GroupTaste } from '../services/groupTaste.js';
import { parseId } from '../validation.js';

export class RecommendationRoutes {
  constructor(db, usage, auth, classifier, tmdb) {
    this.db = db;
    this.usage = usage;
    this.classifier = classifier;
    this.tmdb = tmdb;

    // Unexpected errors are passed to next(), and the error handler in app.js answers with a 500.
    this.router = express.Router();
    this.router.post('/', auth.requireAuth, (req, res, next) => this.recommend(req, res).catch(next));
    this.router.post('/group', auth.requireAuth, (req, res, next) => this.recommendForGroup(req, res).catch(next));
  }

  async recommend(req, res) {
    const { likes, avoid = '' } = req.body;

    // Validate input.
    if (typeof likes !== 'string' || typeof avoid !== 'string') {
      return res.status(400).json({ error: messages.textMustBeString });
    }
    if (likes.trim() === '') {
      return res.status(400).json({ error: messages.likesRequired });
    }
    if (likes.length > config.maxTextLength || avoid.length > config.maxTextLength) {
      return res.status(400).json({ error: messages.textTooLong });
    }

    // Count this call (only valid requests are counted) and set the free-call headers.
    await this.usage.track(req, res);

    // Step 1: the AI model finds the genres.
    let likedGenres;
    let avoidGenres = [];
    try {
      likedGenres = await this.classifier.detectGenres(likes, true);
      if (avoid.trim() !== '') {
        avoidGenres = await this.classifier.detectGenres(avoid, false);
      }
    } catch (err) {
      console.error(err);
      return res.status(500).json({ error: messages.modelFailed });
    }

    // A genre can't be both liked and avoided, so avoiding wins.
    likedGenres = likedGenres.filter((genre) => !avoidGenres.includes(genre));
    if (likedGenres.length === 0) {
      return res.status(200).json({ genres: [], movies: [] });
    }

    // Step 2: TMDB finds the movies.
    let movies;
    try {
      const likedIds = GenreClassifier.toTmdbIds(likedGenres);
      const avoidIds = GenreClassifier.toTmdbIds(avoidGenres);
      movies = await this.tmdb.getMovies(likedIds, avoidIds);
    } catch (err) {
      console.error(err);
      return res.status(500).json({ error: messages.tmdbFailed });
    }

    res.status(200).json({ genres: likedGenres, movies });
  }

  // Movie night: 2 to 5 of the caller's profiles, each with its own saved likes and avoid text.
  // The AI reads each person's text; GroupTaste then combines the genres (anyone's "avoid" vetoes a
  // genre, genres liked by the most people are searched first). The model only ever returns genre
  // names from a fixed list, and the server decides which profiles may be used.
  async recommendForGroup(req, res) {
    const profileIds = RecommendationRoutes.parseProfileIds(req.body.profileIds);
    if (!profileIds) {
      return res.status(400).json({ error: messages.groupProfilesInvalid });
    }

    // Every id must belong to the caller. Someone else's profile looks the same as a missing one.
    const profiles = await this.db.findOwnedProfiles(profileIds, req.user.id);
    if (profiles.length !== profileIds.length) {
      return res.status(404).json({ error: messages.profileNotFound });
    }
    if (profiles.every((profile) => profile.likes.trim() === '')) {
      return res.status(400).json({ error: messages.groupNeedsLikes });
    }
    await this.usage.track(req, res);

    // Step 1: the AI model reads each person's taste.
    let members;
    try {
      members = await this.detectMemberGenres(profiles);
    } catch (err) {
      console.error(err);
      return res.status(500).json({ error: messages.modelFailed });
    }

    // Step 2: combine them into one search.
    const plan = GroupTaste.combine(members.map(({ liked, avoided }) => ({ liked, avoided })));
    const summary = members.map(({ id, name, liked, avoided }) => ({ id, name, likedGenres: liked, avoidedGenres: avoided }));
    if (plan.top.length === 0) {
      return res.status(200).json({ genres: [], vetoed: plan.vetoed, members: summary, movies: [] });
    }

    // Step 3: TMDB finds the movies. The most-liked genres go first; the others only fill the gaps.
    let movies;
    try {
      movies = await this.findGroupMovies(plan);
    } catch (err) {
      console.error(err);
      return res.status(500).json({ error: messages.tmdbFailed });
    }

    res.status(200).json({ genres: [...plan.top, ...plan.rest], vetoed: plan.vetoed, members: summary, movies });
  }

  // Returns a list of 2 to 5 distinct profile ids, or null if the input is not that.
  static parseProfileIds(value) {
    if (!Array.isArray(value)) {
      return null;
    }
    const ids = value.map((item) => parseId(item));
    const distinct = new Set(ids);
    const validCount = ids.length >= 2 && ids.length <= config.maxProfilesPerAccount;
    return validCount && !ids.includes(null) && distinct.size === ids.length ? ids : null;
  }

  // For each profile: { id, name, liked: [genres], avoided: [genres] }.
  // Profiles with no text have no genres. The same text is only classified once.
  async detectMemberGenres(profiles) {
    const seen = new Map();
    const detect = async (text, useTopFallback) => {
      const key = `${useTopFallback}:${text}`;
      if (!seen.has(key)) {
        seen.set(key, text.trim() === '' ? [] : await this.classifier.detectGenres(text, useTopFallback));
      }
      return seen.get(key);
    };

    const members = [];
    for (const profile of profiles) {
      members.push({
        id: profile.id,
        name: profile.name,
        liked: await detect(profile.likes, true),
        avoided: await detect(profile.avoid, false),
      });
    }
    return members;
  }

  // Movies for the top-voted genres first; if that gives fewer than movieCount, add movies from the rest.
  async findGroupMovies(plan) {
    const vetoedIds = GenreClassifier.toTmdbIds(plan.vetoed);
    // Copied, because the client may hand back its cached list and we add to this one.
    const movies = [...await this.tmdb.getMovies(GenreClassifier.toTmdbIds(plan.top), vetoedIds)];

    if (movies.length < config.movieCount && plan.rest.length > 0) {
      const known = new Set(movies.map((movie) => movie.id));
      const more = await this.tmdb.getMovies(GenreClassifier.toTmdbIds(plan.rest), vetoedIds);
      for (const movie of more) {
        if (movies.length < config.movieCount && !known.has(movie.id)) {
          movies.push(movie);
        }
      }
    }
    return movies;
  }
}
