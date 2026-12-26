export function slug(text) {
  return text
    .toLowerCase()
    .replace(/\p{P}+/gu, '')
    .trim()
    .replace(/\s+/gu, '-');
}
