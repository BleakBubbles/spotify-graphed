// Name normalization shared by the data sources, graph and demo.
export const norm = s => String(s).normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/&/g, 'and').replace(/^the /, '').replace(/\s+/g, ' ').trim();

// Tags that describe the listener or place, not the music
export const JUNK_TAGS = new Set([
  'seen live', 'favorites', 'favourites', 'favorite', 'favourite', 'albums i own',
  'all', 'love', 'awesome', 'beautiful', 'amazing', 'cool', 'good', 'best',
  'under 2000 listeners', 'spotify', 'my music', 'check out', 'usa', 'american',
  'british', 'uk', 'english', 'canadian', 'female vocalists', 'male vocalists',
  'female vocalist', 'male vocalist', 'composer', 'producer', 'singer-songwriter',
]);
