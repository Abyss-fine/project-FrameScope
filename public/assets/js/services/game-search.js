export function normalizeName(value) {
  return String(value).normalize('NFKC').toLowerCase().replace(/[™®]/g, '')
    .replace(/[’‘']/g, '').replace(/\s+/g, ' ').trim();
}

export function gameSearchTerm(value) {
  return normalizeName(value).replace(/^gta\s*(v|5)\b/, 'grand theft auto v');
}
