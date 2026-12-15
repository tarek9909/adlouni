import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { plainTitle, titleLines } from './kit.tsx';

/** Titles written in the dashboard (docs/home-dynamic-plan.md, H4). */
const html = (t: string) => titleLines(t).map((l) => renderToStaticMarkup(<>{l}</>));

describe('titleLines', () => {
  it('puts the starred words in italics', () => {
    expect(html('Worn *well*')).toEqual(['Worn <em>well</em>']);
    expect(html('*All* our *rails* today')).toEqual(['<em>All</em> our <em>rails</em> today']);
  });
  it('without stars, the last word of the last line is in italics', () => {
    expect(html('Featured pieces')).toEqual(['Featured <em>pieces</em>']);
    expect(html('Jackets')).toEqual(['<em>Jackets</em>']);
    expect(html('A house that welcomes\nevery generation.')).toEqual(['A house that welcomes', 'every <em>generation.</em>']);
  });
  it('a new line starts a new line; empty lines are dropped', () => {
    expect(html('A house that welcomes\n\n*every generation.*')).toEqual(['A house that welcomes', '<em>every generation.</em>']);
    expect(html('')).toEqual([]);
  });
  it('a lone star is plain text', () => {
    expect(html('5* service')).toEqual(['5* <em>service</em>']);
  });
});

describe('plainTitle', () => {
  it('drops the stars and line breaks', () => {
    expect(plainTitle('A house that welcomes\n*every generation.*')).toBe('A house that welcomes every generation.');
  });
});
