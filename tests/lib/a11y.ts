import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/**
 * Accessibility scan (axe, WCAG 2.1 A and AA). Serious and critical problems fail the test,
 * listed with the rule and the first offending element, so the report says what to fix.
 */
export async function expectAccessible(page: Page, label: string) {
  // a drawer or dialog half-way through fading in has low contrast for a moment: scan the settled page
  // (at most 5 s: a page that keeps something moving, such as the carousel, is scanned as it is)
  await page
    .waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity), undefined, { timeout: 5_000 })
    .catch(() => {});
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  const lines = bad.map((v) => `${label}: ${v.id} (${v.impact}) ${v.help} → ${v.nodes[0]?.target.join(' ')}${v.nodes.length > 1 ? ` and ${v.nodes.length - 1} more` : ''}`);
  // soft: one page's problems don't hide the next page's; the test still fails at the end
  expect.soft(lines, lines.join('\n')).toEqual([]);
}

/** Freezes animations and the caret so screenshots compare reliably. */
export async function still(page: Page) {
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
  await page.addStyleTag({ content: '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}' });
}
