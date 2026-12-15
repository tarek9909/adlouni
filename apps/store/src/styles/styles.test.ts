import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Rules that only a browser can show, checked as text so a refactor cannot drop them unnoticed. */
const css = (f: string) => readFileSync(join(import.meta.dirname, f), 'utf8');
/** The body of the first `@media (query) { ... }` block, by brace matching. */
function media(source: string, query: string): string {
  const at = source.indexOf(`@media ${query}`);
  if (at < 0) return '';
  let depth = 0;
  for (let i = source.indexOf('{', at); i < source.length; i++) {
    if (source[i] === '{') depth++;
    if (source[i] === '}' && --depth === 0) return source.slice(source.indexOf('{', at) + 1, i);
  }
  return '';
}

describe('stylesheet rules', () => {
  it('quick add is not drawn on touch screens (P7.12)', () => {
    expect(media(css('shell.css'), '(hover: none)')).toMatch(/\.pc-quick\s*\{\s*display:\s*none/);
  });
  it('the reduced-motion block stops the page and photo transitions and the band, and hides the pause button (P7.5, P7.6)', () => {
    const block = media(css('base.css'), '(prefers-reduced-motion: reduce)');
    expect(block).toMatch(/::view-transition-old\(\*\)/);
    expect(block).toMatch(/::view-transition-new\(\*\)/);
    expect(block).toMatch(/::view-transition-group\(\*\)/);
    expect(block).toMatch(/\.mq-track\s*\{\s*animation:\s*none/);
  });
  it('a band pauses on hover, on keyboard focus in a link, and when the visitor pauses it (P7.6)', () => {
    const base = css('base.css');
    expect(base).toMatch(/\.mq:hover \.mq-track/);
    expect(base).toMatch(/\.mq:has\(:focus-visible:not\(\.mq-pause\)\) \.mq-track/);
    expect(base).toMatch(/\.mq\.is-paused \.mq-track/);
  });
  it('the 2 / 3 / 4 choice is not overridden between 861 and 1100 px, but phones keep their fixed columns (P8.1)', () => {
    const shell = css('shell.css');
    expect(media(shell, '(max-width: 1100px)')).toMatch(/\.pgrid:not\(\.pgrid-n\)\s*\{\s*--cols:\s*3 !important/);
    expect(media(shell, '(max-width: 860px)')).toMatch(/\.pgrid\.pgrid\s*\{\s*--cols:\s*3 !important/);
    expect(media(shell, '(max-width: 720px)')).toMatch(/\.pgrid\.pgrid\s*\{\s*--cols:\s*2 !important/);
  });
});
