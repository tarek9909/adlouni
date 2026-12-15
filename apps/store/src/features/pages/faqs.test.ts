import { describe, expect, it } from 'vitest';
import { faqsOf } from './InfoPage.tsx';

describe('faqsOf', () => {
  it('reads ### questions with the lines under them', () => {
    const f = faqsOf('Answers to common questions.\n\n### Do I need an account?\nNo.\n\n### How do I pay?\nIn cash.\nWhen it arrives.');
    expect(f).toEqual({ intro: 'Answers to common questions.', items: [{ q: 'Do I need an account?', a: 'No.' }, { q: 'How do I pay?', a: 'In cash.\nWhen it arrives.' }] });
  });
  it('reads **Question?** answer pairs written in one paragraph', () => {
    expect(faqsOf('**Do I need an account?** No. **How do I pay?** In cash when the order arrives.')?.items).toEqual([
      { q: 'Do I need an account?', a: 'No.' },
      { q: 'How do I pay?', a: 'In cash when the order arrives.' },
    ]);
  });
  it('leaves plain text alone', () => {
    expect(faqsOf('We deliver across Lebanon. **Fast**.')).toBeNull();
  });
});
