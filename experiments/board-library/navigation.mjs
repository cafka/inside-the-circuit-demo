// App-owned navigation only. Compatibility is declared by the pinned book catalogue.
const normalizedIdentity = value => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').toLowerCase() : '';
export function compatibleBook(identity, books) {
  const manufacturer = normalizedIdentity(identity?.manufacturer), model = normalizedIdentity(identity?.model);
  if (!manufacturer || !model) return undefined;
  const matches = books.filter(book =>
    [book.manufacturer, ...(Array.isArray(book.manufacturerAliases) ? book.manufacturerAliases : [])]
      .some(name => normalizedIdentity(name) === manufacturer) &&
    normalizedIdentity(book.model) === model && book.compatibility?.startsWith('exact_'));
  return matches.length === 1 ? matches[0] : undefined;
}

export function libraryDestination(base, origin, book) {
  const url = new URL(base, origin);
  url.searchParams.delete('book');
  url.searchParams.delete('open');
  url.searchParams.delete('entry');
  if (book) {
    url.searchParams.set('book', book.id);
    // Explicit cover entry overrides the engine's automatic book opening.
    // Preserve any lesson parameter until the user opens the cover.
    url.searchParams.set('entry', 'cover');
  }
  return url.href;
}

export function screenURL(screen, current, book) {
  const url = new URL(current);
  url.pathname = screen === 'library' ? '/library/' : '/';
  url.searchParams.delete('view');
  url.searchParams.delete('book');
  if (screen === 'library' && book) url.searchParams.set('book', book.id);
  url.hash = screen === 'library' ? '' : screen;
  return url.pathname + url.search + url.hash;
}
