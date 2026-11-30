// Combines what several viewers like and avoid into one search for movie night.
// Pure logic (no database, AI or network), so it is easy to test and explain.
//
// The rules:
//  1. Veto: a genre that ANY viewer wants to avoid is excluded for everyone.
//  2. Consensus: among the rest, genres liked by the most viewers come first ("top").
//     Genres liked by fewer viewers are kept as a fallback ("rest"), used only if "top"
//     does not find enough movies.
export class GroupTaste {
  // members: [{ liked: ['comedy', ...], avoided: ['horror', ...] }], one entry per viewer.
  // Returns { vetoed, top, rest }: three lists of genre names.
  static combine(members) {
    const vetoed = new Set(members.flatMap((member) => member.avoided));

    // Votes: how many viewers like each genre that nobody vetoed.
    const votes = new Map();
    for (const member of members) {
      for (const genre of new Set(member.liked)) {
        if (!vetoed.has(genre)) {
          votes.set(genre, (votes.get(genre) ?? 0) + 1);
        }
      }
    }

    // Most votes first; ties are broken alphabetically so the result is always the same.
    const ranked = [...votes].sort(([genreA, votesA], [genreB, votesB]) =>
      votesB - votesA || genreA.localeCompare(genreB)
    );
    const mostVotes = ranked.length > 0 ? ranked[0][1] : 0;

    return {
      vetoed: [...vetoed].sort(),
      top: ranked.filter(([, count]) => count === mostVotes).map(([genre]) => genre),
      rest: ranked.filter(([, count]) => count < mostVotes).map(([genre]) => genre),
    };
  }
}
