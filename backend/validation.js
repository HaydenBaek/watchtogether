// Small checks shared by the routes. Each returns a clean value, or null when the input is not valid.
const MAX_DATABASE_INTEGER = 2147483647;

// Accepts a URL id like "5" (or the number 5). Rejects "abc", "-1", "1.5", "0" and huge numbers.
export function parseId(value) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return null;
  }
  const text = String(value);
  if (!/^\d+$/.test(text)) {
    return null;
  }
  const id = Number(text);
  return id >= 1 && id <= MAX_DATABASE_INTEGER ? id : null;
}

// Trims a text value and checks its length. Returns null if it is not text or the length is wrong.
export function parseText(value, { min, max }) {
  if (typeof value !== 'string') {
    return null;
  }
  const text = value.trim();
  return text.length >= min && text.length <= max ? text : null;
}
