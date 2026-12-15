import { expect, test } from '@playwright/test';
import type { Locator, Page, TestInfo } from '@playwright/test';
import type { LocalStoreHarness } from '../../apps/web/src/dev/local-store-harness';
import { productionServer } from './production-server';

type HarnessWindow = Window & {
  __intermedLocalStoreHarness: LocalStoreHarness;
};

type StagedAlpha = {
  readonly generationId: string;
  readonly productIds: Readonly<Record<string, string>>;
};

/**
 * M12 accessibility, responsive and touch audit (automated, no new
 * dependencies). Audits every route and key interactive state with synthetic
 * data: home, search (with results), medication detail, favorites (with one
 * entry), calculators (with a result and with validation errors),
 * status/diagnostics/settings, confirmation modal dialog, /interactions
 * (clinical-preview), and /unavailable.
 * Only Playwright built-ins are used (`toMatchAriaSnapshot`, `getByRole`,
 * `page.setViewportSize`, `locator.boundingBox`, `evaluate`, keyboard).
 */

const INTERACTIVE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), ' +
  'select:not([disabled]), textarea:not([disabled]), summary, [tabindex="0"]';

async function harnessReady(page: Page): Promise<void> {
  await page.waitForFunction(
    () =>
      Boolean(
        (window as unknown as Partial<HarnessWindow>)
          .__intermedLocalStoreHarness,
      ),
    undefined,
    { timeout: 10_000 },
  );
}

async function stageAlpha(page: Page): Promise<StagedAlpha> {
  await harnessReady(page);
  return page.evaluate(async () => {
    const harness = (window as unknown as HarnessWindow)
      .__intermedLocalStoreHarness;
    return harness.stageAndActivate('alpha');
  });
}

async function gotoRoute(page: Page, serverUrl: string, path: string) {
  await page.goto(`${serverUrl}${path}`);
  await expect(
    page.getByRole('heading', { level: 1 }),
    `route ${path} renders its h1`,
  ).toBeVisible();
  // Shell readiness toggles ShellStatus buttons asynchronously. Settle it
  // before any traversal is computed, or a late button shifts Tab order.
  // Exact text: the install copy on /status quotes the same phrase.
  await expect(
    page
      .getByText('Shell available offline', { exact: true })
      .or(page.getByText('Shell unavailable offline', { exact: true })),
    'shell readiness settles before the audit',
  ).toBeVisible({ timeout: 20_000 });
}

async function auditLang(page: Page) {
  await expect(page.locator('html')).toHaveAttribute('lang', /.+/);
}

async function auditTitle(page: Page, expectedTitle: string) {
  await expect(page).toHaveTitle(expectedTitle);
}

async function auditLandmarksAndHeadings(page: Page, h1Name: string) {
  await expect(page.getByRole('main')).toHaveCount(1);
  const h1 = page.getByRole('heading', { level: 1 });
  await expect(h1).toHaveCount(1);
  await expect(h1).toHaveAccessibleName(h1Name);
  // The h1 carries the route's accessible name at the top of the main
  // landmark; the aria snapshot pins role, name and level together.
  await expect(h1).toMatchAriaSnapshot(`- heading "${h1Name}" [level=1]`);
  const levels = await page
    .locator('h1, h2, h3, h4, h5, h6')
    .evaluateAll((headings) =>
      headings.map((heading) => Number(heading.tagName.slice(1))),
    );
  expect(levels.length).toBeGreaterThan(0);
  expect(levels[0]).toBe(1);
  for (let index = 1; index < levels.length; index += 1) {
    expect(
      (levels[index] ?? 1) - (levels[index - 1] ?? 1),
      `heading level must not skip (h${levels[index - 1]} -> h${levels[index]})`,
    ).toBeLessThanOrEqual(1);
  }
}

async function auditControlNames(page: Page) {
  // Every form control has an accessible name; addressed by role with a name
  // wherever the role supports it.
  const controls = page.locator('input, select, textarea');
  const controlCount = await controls.count();
  for (let index = 0; index < controlCount; index += 1) {
    const control = controls.nth(index);
    if (!(await control.isVisible())) continue;
    await expect(
      control,
      `form control ${index} has a name`,
    ).toHaveAccessibleName(/.+/);
  }
  const buttons = page.getByRole('button');
  const buttonCount = await buttons.count();
  for (let index = 0; index < buttonCount; index += 1) {
    await expect(
      buttons.nth(index),
      `button ${index} has a name`,
    ).toHaveAccessibleName(/.+/);
  }
  const images = page.locator('img');
  const imageCount = await images.count();
  for (let index = 0; index < imageCount; index += 1) {
    expect(
      await images.nth(index).getAttribute('alt'),
      `image ${index} has alt text`,
    ).not.toBeNull();
  }
}

async function auditSkipLink(page: Page) {
  // Tab from the top reaches the skip link; activating it lands focus on the
  // main content. The bound loop mirrors keyboard-update.spec.ts so a trap
  // fails the test instead of hanging it.
  const skip = page.getByRole('link', { name: 'Skip to content' });
  const traversalBound = (await page.locator(INTERACTIVE_SELECTOR).count()) + 2;
  for (let presses = 0; presses < traversalBound; presses += 1) {
    if (
      await skip.evaluate((link) => link === link.ownerDocument.activeElement)
    )
      break;
    await page.keyboard.press('Tab');
  }
  await expect(skip, 'skip link is reachable by Tab').toBeFocused();
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('main'),
    'skip link lands focus on the main content',
  ).toBeFocused();
}

type FocusStyleSnapshot = {
  readonly outlineColor: string;
  readonly outlineStyle: string;
  readonly outlineWidth: string;
  readonly boxShadow: string;
};

/** Computed focus-relevant styles while no control is focused. */
async function unfocusedStyleSnapshots(
  controls: ReturnType<Page['locator']>,
): Promise<FocusStyleSnapshot[]> {
  return controls.evaluateAll((elements) =>
    elements.map((element) => {
      const style = getComputedStyle(element);
      return {
        outlineColor: style.outlineColor,
        outlineStyle: style.outlineStyle,
        outlineWidth: style.outlineWidth,
        boxShadow: style.boxShadow,
      };
    }),
  );
}

async function expectVisibleFocusIndicator(
  target: ReturnType<Page['locator']>,
  unfocused: FocusStyleSnapshot,
) {
  // A focus indicator must appear or change on focus. An always-present
  // shadow (or an outline that was already there) is not a focus indicator,
  // and a fully transparent colour is invisible.
  const indicator = await target.evaluate((element, before) => {
    const isTransparent = (color: string) => {
      const normalized = color.trim().toLowerCase();
      if (normalized === 'transparent') return true;
      const rgba = /^rgba?\(([^)]+)\)$/.exec(normalized);
      if (!rgba?.[1]) return false;
      const parts = rgba[1].split(/[\s,/]+/).filter(Boolean);
      return parts.length === 4 && Number.parseFloat(parts[3] ?? '1') === 0;
    };
    const isTransparentBoxShadow = (boxShadow: string) => {
      if (boxShadow === 'none') return true;
      const colors = boxShadow.match(/rgba?\([^)]*\)|\btransparent\b/g) ?? [];
      return colors.length > 0 && colors.every(isTransparent);
    };
    const style = getComputedStyle(element);
    const outlineVisible =
      style.outlineStyle !== 'none' &&
      Number.parseFloat(style.outlineWidth) > 0 &&
      !isTransparent(style.outlineColor);
    const outlineChanged =
      style.outlineStyle !== before.outlineStyle ||
      Number.parseFloat(style.outlineWidth) !==
        Number.parseFloat(before.outlineWidth) ||
      style.outlineColor !== before.outlineColor;
    const boxShadowVisible =
      style.boxShadow !== 'none' && !isTransparentBoxShadow(style.boxShadow);
    const boxShadowChanged = style.boxShadow !== before.boxShadow;
    return (
      (outlineVisible && outlineChanged) ||
      (boxShadowVisible && boxShadowChanged)
    );
  }, unfocused);
  expect(
    indicator,
    'focused control shows an outline or box-shadow that differs from its unfocused state',
  ).toBe(true);
}

/** DOM-order indexes (over INTERACTIVE_SELECTOR) of the Tab-reachable set. */
async function tabbableIndexes(page: Page): Promise<number[]> {
  return page.locator(INTERACTIVE_SELECTOR).evaluateAll((elements) => {
    const visible = (element: Element) => {
      if (!(element instanceof HTMLElement)) return false;
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return false;
      const style = getComputedStyle(element);
      return style.display !== 'none' && style.visibility !== 'hidden';
    };
    const checkedRadio = new Set<string>();
    for (const element of elements) {
      if (
        element instanceof HTMLInputElement &&
        element.type === 'radio' &&
        element.checked &&
        element.name
      )
        checkedRadio.add(element.name);
    }
    const seenUncheckedRadio = new Set<string>();
    const tabbable: number[] = [];
    elements.forEach((element, index) => {
      if (!visible(element)) return;
      if (element instanceof HTMLInputElement && element.type === 'radio') {
        // In a checked radio group only the checked radio is in Tab order;
        // in an unchecked group only the first radio is a forward Tab stop
        // (remaining options are reached with arrow keys).
        if (element.name) {
          if (checkedRadio.has(element.name)) {
            if (!element.checked) return;
          } else if (seenUncheckedRadio.has(element.name)) {
            return;
          } else {
            seenUncheckedRadio.add(element.name);
          }
        }
      }
      tabbable.push(index);
    });
    return tabbable;
  });
}

async function auditTabTraversal(page: Page) {
  const controls = page.locator(INTERACTIVE_SELECTOR);
  const expected = await tabbableIndexes(page);
  expect(expected.length).toBeGreaterThan(0);
  // Capture unfocused styles before Tab traversal starts; comparing against
  // them is what distinguishes a focus indicator from an always-on decoration.
  const unfocused = await unfocusedStyleSnapshots(controls);
  // Start from a deterministic point: earlier checks (the skip link) leave
  // the sequential starting point mid-page, and blur() does not reset it.
  // The skip link itself was already proven Tab-reachable from the top, so
  // focus it and traverse the rest in strict DOM order. Wrapping passes
  // through the document in Chromium, which records no control index and
  // is skipped below rather than mistaken for a trap.
  await page.getByRole('link', { name: 'Skip to content' }).focus();
  const visited: number[] = [];
  const seen = new Set<number>();
  for (let presses = 0; presses < expected.length + 2; presses += 1) {
    await page.keyboard.press('Tab');
    const index = await page.evaluate((selector) => {
      const elements = Array.from(document.querySelectorAll(selector));
      return elements.indexOf(document.activeElement as Element);
    }, INTERACTIVE_SELECTOR);
    if (index === -1) continue;
    visited.push(index);
    if (!seen.has(index)) {
      seen.add(index);
      const before = unfocused[index];
      if (before === undefined)
        throw new Error(
          `missing unfocused style snapshot for control ${index}`,
        );
      await expectVisibleFocusIndicator(controls.nth(index), before);
    }
  }
  // Full coverage in DOM order, then the wrap back to the top: every
  // interactive control reachable, in order, with no keyboard trap.
  const rotation = [...expected.slice(1), ...expected.slice(0, 1)];
  expect(
    visited.slice(0, expected.length),
    'Tab reaches every control in DOM order and wraps',
  ).toEqual(rotation);
  expect(visited.length).toBeGreaterThan(expected.length);
}

async function auditNarrowViewport(page: Page) {
  await page.setViewportSize({ width: 320, height: 640 });
  await expect(
    page.getByRole('heading', { level: 1 }),
    'route heading stays visible at 320x640',
  ).toBeVisible();
  const overflow = await page.evaluate(() => {
    const clipped: string[] = [];
    const clippedText: string[] = [];
    const labelOf = (element: HTMLElement) => {
      const className = element.getAttribute('class');
      return (
        element.tagName.toLowerCase() +
        (className ? `.${className.split(/\s+/)[0]}` : '')
      );
    };
    const visuallyHidden = (
      element: HTMLElement,
      style: CSSStyleDeclaration,
    ) => {
      // Skip links and screen-reader-only text are hidden on purpose: a
      // transformed skip link, a clipped 1x1 box, or an explicit class.
      if (element.closest('.skip-link, .sr-only, .visually-hidden'))
        return true;
      const rect = element.getBoundingClientRect();
      if (rect.width <= 1 && rect.height <= 1) return true;
      return style.clipPath !== 'none';
    };
    const clipsHorizontally = (overflowX: string) =>
      overflowX === 'hidden' || overflowX === 'clip';
    for (const element of document.querySelectorAll('body *')) {
      if (!(element instanceof HTMLElement)) continue;
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const style = getComputedStyle(element);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      if (
        (rect.left < window.innerWidth && rect.right > window.innerWidth + 1) ||
        (rect.left < -1 && rect.right > 1)
      ) {
        clipped.push(labelOf(element));
      }
      // Text scrolling inside `auto`/`scroll` containers can be reached;
      // text cropped by `hidden`/`clip` is lost. Form controls scroll their
      // own values by design and are not containers to measure.
      if (!clipsHorizontally(style.overflowX)) continue;
      if (element.matches('input, select, textarea')) continue;
      if (!(element.textContent ?? '').trim()) continue;
      if (visuallyHidden(element, style)) continue;
      if (element.scrollWidth > element.clientWidth + 1) {
        clippedText.push(
          `${labelOf(element)} scrollWidth ${element.scrollWidth} > clientWidth ${element.clientWidth}`,
        );
      }
    }
    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      clipped: [...new Set(clipped)].slice(0, 20),
      clippedText: [...new Set(clippedText)].slice(0, 20),
    };
  });
  expect(
    overflow.scrollWidth,
    `no horizontal page scroll at 320x640 (scrollWidth ${overflow.scrollWidth} <= ${overflow.innerWidth})`,
  ).toBeLessThanOrEqual(overflow.innerWidth + 1);
  expect(overflow.clipped, 'no text clipped off-screen at 320x640').toEqual([]);
  expect(
    overflow.clippedText,
    'no text cropped inside overflow-hidden/clip containers at 320x640',
  ).toEqual([]);
}

async function auditReducedMotion(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(
    await page.evaluate(
      () => matchMedia('(prefers-reduced-motion: reduce)').matches,
    ),
  ).toBe(true);
  const animated = await page.evaluate(() => {
    const offenders: string[] = [];
    for (const element of document.querySelectorAll('body *')) {
      if (!(element instanceof HTMLElement)) continue;
      const style = getComputedStyle(element);
      const transitioning = style.transitionDuration
        .split(',')
        .some((value) => Number.parseFloat(value) > 0);
      const animating =
        style.animationName !== 'none' &&
        style.animationDuration
          .split(',')
          .some((value) => Number.parseFloat(value) > 0);
      if (transitioning || animating)
        offenders.push(
          element.tagName.toLowerCase() +
            (element.className
              ? `.${String(element.className).split(' ')[0]}`
              : ''),
        );
    }
    return [...new Set(offenders)].slice(0, 20);
  });
  expect(animated, 'reduced motion disables transitions/animations').toEqual(
    [],
  );
}

async function auditTouchTargets(
  page: Page,
  testInfo: TestInfo,
  route: string,
): Promise<void> {
  // Phone project only. Primary actions must be at least 44x44 CSS px;
  // inline text links (display:inline inside prose) are measured and
  // reported without failing.
  if (testInfo.project.name !== 'webkit-phone') return;
  const targets = page.locator(
    'a[href]:visible, button:visible:not([disabled]), ' +
      'input:visible:not([disabled]), select:visible:not([disabled]), ' +
      'textarea:visible:not([disabled]), summary:visible',
  );
  const count = await targets.count();
  let smallest = '';
  let smallestArea = Number.POSITIVE_INFINITY;
  for (let index = 0; index < count; index += 1) {
    const target = targets.nth(index);
    const measured = await target.evaluate((element) => {
      const boxOf = (node: Element) => {
        const rect = node.getBoundingClientRect();
        return { width: rect.width, height: rect.height };
      };
      // A wrapped radio is toggled through its label: the label is the
      // effective touch target.
      const node =
        element instanceof HTMLInputElement &&
        element.type === 'radio' &&
        element.closest('label')
          ? (element.closest('label') as HTMLElement)
          : element;
      const role =
        element.tagName.toLowerCase() +
        (element.getAttribute('class')
          ? `.${String(element.getAttribute('class')).split(' ')[0]}`
          : '');
      const name =
        element.getAttribute('aria-label') ??
        element.textContent?.trim().slice(0, 40) ??
        '';
      const inline =
        element.tagName === 'A' &&
        getComputedStyle(element).display === 'inline';
      return { ...boxOf(node), role, name, inline };
    });
    const area = measured.width * measured.height;
    if (area < smallestArea) {
      smallestArea = area;
      smallest = `${measured.role} "${measured.name}" ${measured.width.toFixed(0)}x${measured.height.toFixed(0)}`;
    }
    console.log(
      `TOUCH_TARGET ${route} ${measured.inline ? 'inline' : 'primary'} ` +
        `${measured.role} "${measured.name}" ` +
        `${measured.width.toFixed(1)}x${measured.height.toFixed(1)}`,
    );
    if (measured.inline) continue;
    expect(
      measured.width,
      `${measured.role} "${measured.name}" is at least 44px wide`,
    ).toBeGreaterThanOrEqual(44);
    expect(
      measured.height,
      `${measured.role} "${measured.name}" is at least 44px tall`,
    ).toBeGreaterThanOrEqual(44);
  }
  console.log(
    `TOUCH_TARGET ${route} summary: ${count} targets, smallest ${smallest}`,
  );
}

async function auditAriaReferences(page: Page) {
  const violations = await page.evaluate(() => {
    const attrs = ['aria-labelledby', 'aria-describedby', 'aria-controls'];
    const selector = attrs.map((attr) => `[${attr}]`).join(', ');
    const issues: string[] = [];
    for (const element of document.querySelectorAll(selector)) {
      const className = element.getAttribute('class')?.trim().split(/\s+/)[0];
      const tag =
        element.tagName.toLowerCase() + (className ? `.${className}` : '');
      for (const attr of attrs) {
        const raw = element.getAttribute(attr);
        if (raw === null) continue;
        const ids = raw.trim().split(/\s+/).filter(Boolean);
        if (ids.length === 0) {
          issues.push(`${tag} has empty ${attr}`);
          continue;
        }
        for (const id of ids) {
          if (document.getElementById(id) === null) {
            issues.push(`${tag} ${attr} references missing id "${id}"`);
          }
        }
      }
    }
    return issues;
  });
  expect(
    violations,
    'every aria-labelledby, aria-describedby, and aria-controls IDREF resolves',
  ).toEqual([]);
}

type RgbaColor = {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
};

function parseRgbaColor(raw: string): RgbaColor | null {
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  const match = /^rgba?\(([^)]+)\)$/.exec(normalized);
  if (!match?.[1]) return null;
  const parts = match[1].split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3 || parts.length > 4) return null;
  const r = Number.parseFloat(parts[0] ?? '');
  const g = Number.parseFloat(parts[1] ?? '');
  const b = Number.parseFloat(parts[2] ?? '');
  const a = parts.length === 4 ? Number.parseFloat(parts[3] ?? '1') : 1;
  if ([r, g, b, a].some(Number.isNaN)) return null;
  return { r, g, b, a };
}

function relativeLuminance(color: RgbaColor): number {
  const linearize = (channel: number) => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  return (
    0.2126 * linearize(color.r) +
    0.7152 * linearize(color.g) +
    0.0722 * linearize(color.b)
  );
}

function contrastRatioOf(fg: RgbaColor, bg: RgbaColor): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

async function auditTextContrast(page: Page) {
  const samples = await page.evaluate(() => {
    const isHiddenHost = (element: HTMLElement, style: CSSStyleDeclaration) => {
      if (
        element.closest(
          '[hidden], .skip-link, .sr-only, .visually-hidden, .calculator-unit-label',
        )
      )
        return true;
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        Number.parseFloat(style.opacity) === 0 ||
        style.clipPath !== 'none'
      )
        return true;
      const rect = element.getBoundingClientRect();
      return rect.width <= 1 || rect.height <= 1;
    };
    const opaqueBg = (start: Element): string | null => {
      let current: Element | null = start;
      while (current) {
        const style = getComputedStyle(current);
        if (style.backgroundImage !== 'none') return null;
        const bg = style.backgroundColor.trim().toLowerCase();
        if (bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)') return bg;
        current = current.parentElement;
      }
      return 'rgb(255, 255, 255)';
    };
    const seen = new Set<HTMLElement>();
    const results: {
      label: string;
      text: string;
      color: string;
      backgroundColor: string;
      fontSize: string;
      fontWeight: string;
    }[] = [];
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
    );
    let node = walker.nextNode();
    while (node) {
      const text = (node.nodeValue ?? '').trim();
      const parent = node.parentElement;
      if (
        text &&
        parent instanceof HTMLElement &&
        !seen.has(parent) &&
        !parent.matches('script, style, noscript, template')
      ) {
        seen.add(parent);
        const style = getComputedStyle(parent);
        const bg = isHiddenHost(parent, style) ? null : opaqueBg(parent);
        if (bg !== null) {
          const cls = parent.getAttribute('class')?.trim().split(/\s+/)[0];
          results.push({
            label: parent.tagName.toLowerCase() + (cls ? `.${cls}` : ''),
            text: text.slice(0, 30),
            color: style.color,
            backgroundColor: bg,
            fontSize: style.fontSize,
            fontWeight: style.fontWeight,
          });
        }
      }
      node = walker.nextNode();
    }
    return results;
  });

  const violations: string[] = [];
  for (const sample of samples) {
    const fg = parseRgbaColor(sample.color);
    const bg = parseRgbaColor(sample.backgroundColor);
    if (!fg || !bg || fg.a < 0.999 || bg.a < 0.999) continue;
    const fontSize = Number.parseFloat(sample.fontSize);
    const weight =
      Number.parseInt(sample.fontWeight, 10) ||
      (sample.fontWeight === 'bold' ? 700 : 400);
    const threshold =
      fontSize >= 24 || (fontSize >= 18.66 && weight >= 700) ? 3 : 4.5;
    const ratio = contrastRatioOf(fg, bg);
    if (ratio < threshold) {
      violations.push(
        `${sample.label} "${sample.text}" contrast ${ratio.toFixed(2)}:1 < ${threshold}:1 (${sample.color} on ${sample.backgroundColor})`,
      );
    }
  }
  expect(
    violations.slice(0, 20),
    'visible text meets WCAG 1.4.3 contrast minimums (4.5:1 normal, 3:1 large)',
  ).toEqual([]);
}

async function auditModalDialog(
  page: Page,
  dialog: Locator,
  trigger?: Locator,
) {
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute('role', 'alertdialog');
  await expect(dialog).toHaveAttribute('aria-modal', 'true');
  const labels = await dialog.evaluate((element) => {
    const resolveAttr = (attr: 'aria-labelledby' | 'aria-describedby') => {
      const raw = element.getAttribute(attr)?.trim() ?? '';
      if (!raw) return { missing: ['<empty>'], text: '' };
      const missing: string[] = [];
      const parts: string[] = [];
      for (const id of raw.split(/\s+/).filter(Boolean)) {
        const target = element.ownerDocument.getElementById(id);
        if (!target) missing.push(id);
        else parts.push((target.textContent ?? '').trim());
      }
      return { missing, text: parts.join(' ').trim() };
    };
    return {
      labelledBy: resolveAttr('aria-labelledby'),
      describedBy: resolveAttr('aria-describedby'),
    };
  });
  expect(labels.labelledBy.missing, 'modal aria-labelledby resolves').toEqual(
    [],
  );
  expect(labels.labelledBy.text, 'modal aria-labelledby has text').not.toBe('');
  await expect(dialog).toHaveAccessibleName(labels.labelledBy.text);
  expect(labels.describedBy.missing, 'modal aria-describedby resolves').toEqual(
    [],
  );
  expect(labels.describedBy.text, 'modal aria-describedby has text').not.toBe(
    '',
  );

  await auditAriaReferences(page);
  await auditTextContrast(page);

  const buttons = dialog.locator('button:not([disabled])');
  const count = await buttons.count();
  expect(count).toBeGreaterThanOrEqual(2);
  await expect(
    buttons.first(),
    'modal opens with focus on first button',
  ).toBeFocused();

  const unfocusedOthers = await unfocusedStyleSnapshots(buttons);
  for (let index = 1; index < count; index += 1) {
    await page.keyboard.press('Tab');
    await expect(buttons.nth(index)).toBeFocused();
    const before = unfocusedOthers[index];
    if (before === undefined)
      throw new Error(`missing unfocused snapshot for modal button ${index}`);
    await expectVisibleFocusIndicator(buttons.nth(index), before);
  }
  const firstUnfocused = (await unfocusedStyleSnapshots(buttons.first()))[0];
  if (firstUnfocused === undefined)
    throw new Error('missing unfocused snapshot for first modal button');

  await page.keyboard.press('Tab');
  await expect(
    buttons.first(),
    'Tab wraps from last to first modal button',
  ).toBeFocused();
  await expectVisibleFocusIndicator(buttons.first(), firstUnfocused);

  await page.keyboard.press('Shift+Tab');
  await expect(
    buttons.last(),
    'Shift+Tab wraps from first to last modal button',
  ).toBeFocused();
  for (let index = count - 2; index >= 0; index -= 1) {
    await page.keyboard.press('Shift+Tab');
    await expect(buttons.nth(index)).toBeFocused();
  }

  await page.keyboard.press('Escape');
  await expect(dialog, 'Escape dismisses modal dialog').toBeHidden();
  if (trigger) {
    await expect(
      trigger,
      'Escape restores focus to dialog trigger',
    ).toBeFocused();
  }
}

async function auditRoute(
  page: Page,
  testInfo: TestInfo,
  route: string,
  h1Name: string,
  expectedTitle: string,
) {
  await auditLang(page);
  await auditTitle(page, expectedTitle);
  await auditLandmarksAndHeadings(page, h1Name);
  await auditControlNames(page);
  await auditAriaReferences(page);
  await auditTextContrast(page);
  await auditSkipLink(page);
  await auditTabTraversal(page);
  await auditNarrowViewport(page);
  await auditReducedMotion(page);
  await auditTouchTargets(page, testInfo, route);
}

test.describe('m12 accessibility audit', () => {
  test('home route is accessible, responsive and touch-ready', async ({
    page,
  }, testInfo) => {
    test.slow();
    const server = await productionServer();
    try {
      await gotoRoute(page, server.url, '/');
      await auditRoute(
        page,
        testInfo,
        'home',
        'A foundation for InterMED',
        'Overview · InterMED · Development',
      );
    } finally {
      await server.close();
    }
  });

  test('search route with synthetic results is accessible, responsive and touch-ready', async ({
    page,
  }, testInfo) => {
    test.slow();
    const server = await productionServer();
    server.revision('harness');
    try {
      await page.goto(`${server.url}/status`);
      await stageAlpha(page);
      await gotoRoute(page, server.url, '/search');
      const input = page.getByRole('searchbox', {
        name: /Search local medications by name/,
      });
      await expect(input).toBeEnabled();
      await input.fill('fictivol');
      await expect(
        page.getByRole('link', { name: /Open Fictivol alpha/ }),
      ).toBeVisible();
      await auditRoute(
        page,
        testInfo,
        'search',
        'Local medication search',
        'Medication search · InterMED · Development',
      );
    } finally {
      await server.close();
    }
  });

  test('search recent-search replay restores input focus and keeps polite live region mounted', async ({
    page,
  }) => {
    test.slow();
    const server = await productionServer();
    server.revision('harness');
    try {
      await page.goto(`${server.url}/status`);
      await stageAlpha(page);
      await gotoRoute(page, server.url, '/search');
      const input = page.locator('#local-medication-search');
      await expect(input).toBeEnabled();
      await input.fill('fictivol');
      const result = page.getByRole('link', { name: /Open Fictivol alpha/ });
      await expect(result).toBeVisible();
      await result.click();
      await expect(
        page.getByRole('heading', { name: 'Fictivol alpha', level: 1 }),
      ).toBeVisible();

      await gotoRoute(page, server.url, '/search');
      const liveRegion = page.locator(
        'p.preferences-status[role="status"][aria-live="polite"]',
      );
      await expect(liveRegion).toHaveCount(1);
      expect(
        await liveRegion.evaluate((el) => el.closest('[aria-busy="true"]')),
      ).toBeNull();

      const replayButton = page.getByRole('button', {
        name: 'Search again for fictivol',
      });
      await expect(replayButton).toBeVisible();
      await replayButton.focus();
      await page.keyboard.press('Enter');

      await expect(input).toHaveValue('fictivol');
      await expect(input).toBeFocused();
      await expect(liveRegion).toHaveCount(1);
      await expect(
        page.getByRole('link', { name: /Open Fictivol alpha/ }),
      ).toBeVisible();

      await input.fill('');
      await page.getByRole('button', { name: 'Clear recent searches' }).click();
      await page.getByRole('button', { name: 'Clear searches' }).click();
      await expect(liveRegion).toHaveText('Recent searches cleared.');
    } finally {
      await server.close();
    }
  });

  test('search Retry search restores input focus and renders search-error alert', async ({
    page,
  }) => {
    test.slow();
    const server = await productionServer();
    server.revision('harness');
    try {
      await page.goto(`${server.url}/status`);
      await stageAlpha(page);
      await gotoRoute(page, server.url, '/search');
      const input = page.locator('#local-medication-search');
      await expect(input).toBeEnabled();
      await expect(page.getByText('No recent searches yet.')).toBeVisible();

      await page.evaluate(() => {
        const original = IDBObjectStore.prototype.index;
        IDBObjectStore.prototype.index = function (name) {
          if (this.name === 'products') {
            IDBObjectStore.prototype.index = original;
            throw new DOMException(
              'Synthetic search read failure',
              'AbortError',
            );
          }
          return original.call(this, name);
        };
      });

      await input.fill('fictivol');
      const alert = page.locator('.search-error[role="alert"]');
      await expect(alert).toBeVisible();
      await expect(alert).toContainText('Search is temporarily unavailable.');

      const retryButton = page.getByRole('button', { name: 'Retry search' });
      await retryButton.focus();
      await page.keyboard.press('Enter');

      await expect(input).toBeFocused();
      await expect(
        page.getByRole('link', { name: /Open Fictivol alpha/ }),
      ).toBeVisible();
    } finally {
      await server.close();
    }
  });

  test('medication detail route with synthetic data is accessible, responsive and touch-ready', async ({
    page,
  }, testInfo) => {
    test.slow();
    const server = await productionServer();
    server.revision('harness');
    try {
      await page.goto(`${server.url}/status`);
      const alpha = await stageAlpha(page);
      const productId = alpha.productIds['SP-FICTIVOL'] ?? '';
      expect(productId).not.toBe('');
      await gotoRoute(
        page,
        server.url,
        `/medication/${encodeURIComponent(productId)}`,
      );
      await expect(
        page.getByRole('heading', { name: 'Fictivol alpha', level: 1 }),
      ).toBeVisible();
      await expect(
        page.getByRole('button', { name: 'Favorite' }),
      ).toBeVisible();
      await auditRoute(
        page,
        testInfo,
        'detail',
        'Fictivol alpha',
        'Fictivol alpha · InterMED · Development',
      );
    } finally {
      await server.close();
    }
  });

  test('favorites route with a synthetic entry is accessible, responsive and touch-ready', async ({
    page,
  }, testInfo) => {
    test.slow();
    const server = await productionServer();
    server.revision('harness');
    try {
      await page.goto(`${server.url}/status`);
      await stageAlpha(page);
      await page.goto(`${server.url}/search`);
      const input = page.getByRole('searchbox');
      await expect(input).toBeEnabled();
      await input.fill('fictivol');
      const result = page.getByRole('link', {
        name: 'Open Fictivol alpha',
        exact: false,
      });
      await expect(result).toBeVisible();
      await result.click();
      await expect(
        page.getByRole('heading', { name: 'Fictivol alpha', level: 1 }),
      ).toBeVisible();
      const toggle = page.getByRole('button', { name: 'Favorite' });
      await expect(toggle).toBeVisible();
      await expect(toggle).toHaveAttribute('aria-pressed', 'false');
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-pressed', 'true');
      await gotoRoute(page, server.url, '/favorites');
      await expect(
        page.getByRole('link', { name: 'Fictivol alpha' }),
      ).toBeVisible();
      await auditRoute(
        page,
        testInfo,
        'favorites',
        'Favorites',
        'Favorites · InterMED · Development',
      );
    } finally {
      await server.close();
    }
  });

  test('calculators route with a result is accessible, responsive and touch-ready', async ({
    page,
  }, testInfo) => {
    test.slow();
    const server = await productionServer();
    try {
      await gotoRoute(page, server.url, '/calculators');
      await page.getByLabel('Height unit').selectOption('cm');
      await page.getByLabel('Weight', { exact: true }).fill('70');
      await page.getByLabel('Height', { exact: true }).fill('175');
      await page.getByLabel('Age in years').fill('30');
      await page.getByRole('button', { name: 'Calculate' }).click();
      await expect(page.getByText('Result: 22.9 kg/m²')).toBeVisible();
      // The evidence claims the details were disclosed, so audit them open:
      // assert the contents render, then keep them open for the 320px pass.
      const details = page
        .locator('details')
        .filter({ hasText: 'Calculation details' });
      await expect(details).not.toHaveAttribute('open', '');
      await details.locator('summary').click();
      await expect(details).toHaveAttribute('open', '');
      await expect(
        details.getByText('Unrounded value'),
        'calculation details are open and visible before the audit',
      ).toBeVisible();
      // Unrounded value plus one echo per calculator input (weight/height/age).
      await expect(details.locator('dd')).toHaveCount(4);
      await auditRoute(
        page,
        testInfo,
        'calculators',
        'Calculators',
        'Calculators · InterMED · Development',
      );
    } finally {
      await server.close();
    }
  });

  test('status route with diagnostics and settings is accessible, responsive and touch-ready', async ({
    page,
  }, testInfo) => {
    test.slow();
    const server = await productionServer();
    server.revision('harness');
    try {
      await page.goto(`${server.url}/status`);
      await stageAlpha(page);
      await gotoRoute(page, server.url, '/status');
      await expect(page.getByTestId('dataset-section')).toHaveAttribute(
        'data-dataset-state',
        'ready',
      );
      await expect(
        page.getByRole('region', { name: 'Diagnostics', exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole('heading', { name: 'Local preferences' }),
      ).toBeVisible();
      await auditRoute(
        page,
        testInfo,
        'status',
        'Development status',
        'Development status · InterMED · Development',
      );
    } finally {
      await server.close();
    }
  });

  test('confirmation modal dialog traps focus, announces semantics and restores focus on Escape', async ({
    page,
  }) => {
    test.slow();
    const server = await productionServer();
    server.revision('harness');
    try {
      await page.goto(`${server.url}/status`);
      await stageAlpha(page);
      await gotoRoute(page, server.url, '/status');
      const trigger = page.getByRole('button', {
        name: 'Clear recent searches',
      });
      await expect(trigger).toBeVisible();
      await trigger.focus();
      await page.keyboard.press('Enter');
      const dialog = page.getByRole('alertdialog', {
        name: 'Clear recent searches?',
      });
      await auditModalDialog(page, dialog, trigger);
    } finally {
      await server.close();
    }
  });

  test('calculators route validation errors announce issues, link descriptions and remain accessible', async ({
    page,
  }, testInfo) => {
    test.slow();
    const server = await productionServer();
    try {
      await gotoRoute(page, server.url, '/calculators');
      await page
        .getByRole('radio', { name: /eGFR, CKD-EPI 2021 creatinine/ })
        .check();
      await page.getByLabel('Serum creatinine', { exact: true }).fill('abc');
      await page.getByRole('button', { name: 'Calculate' }).click();

      const firstInvalid = page.locator('input[aria-invalid="true"]').first();
      await expect(
        firstInvalid,
        'initial focus moves to the first invalid control',
      ).toBeFocused();

      const invalidNumerics = page.locator('input[aria-invalid="true"]');
      expect(await invalidNumerics.count()).toBeGreaterThanOrEqual(2);
      const invalidCategory = page.locator(
        'fieldset[role="radiogroup"][aria-invalid="true"]',
      );
      await expect(invalidCategory).toHaveCount(1);

      const errorLinks = await page.evaluate(() => {
        const targets = Array.from(
          document.querySelectorAll(
            'input[aria-invalid="true"], fieldset[role="radiogroup"][aria-invalid="true"]',
          ),
        );
        return targets.map((element) => {
          const ids = (element.getAttribute('aria-describedby') ?? '')
            .trim()
            .split(/\s+/)
            .filter(Boolean);
          const errorTexts = ids
            .filter((id) => id.endsWith('-error'))
            .map((id) =>
              (document.getElementById(id)?.textContent ?? '').trim(),
            )
            .filter(Boolean);
          return {
            tag: element.tagName.toLowerCase(),
            describedByCount: ids.length,
            errorTexts,
          };
        });
      });
      expect(errorLinks.length).toBeGreaterThanOrEqual(3);
      for (const link of errorLinks) {
        expect(link.describedByCount).toBeGreaterThanOrEqual(2);
        expect(link.errorTexts.length).toBeGreaterThan(0);
      }

      const alertRegion = page.locator('.calculator-errors[role="alert"]');
      await expect(alertRegion).toBeVisible();
      await expect(alertRegion).toHaveAttribute('aria-atomic', 'true');
      await expect(alertRegion).toContainText(
        'These inputs cannot be calculated:',
      );

      await auditRoute(
        page,
        testInfo,
        'calculators-errors',
        'Calculators',
        'Calculators · InterMED · Development',
      );
    } finally {
      await server.close();
    }
  });

  test('interactions preview route is accessible, responsive and touch-ready', async ({
    page,
  }, testInfo) => {
    test.slow();
    const server = await productionServer();
    server.revision('clinical-preview');
    try {
      await gotoRoute(page, server.url, '/interactions');
      await page
        .getByRole('button', { name: 'Load fictional examples' })
        .click();
      await expect(
        page.getByRole('link', { name: /Find a fictional/ }),
      ).toBeVisible();
      await auditRoute(
        page,
        testInfo,
        'interactions',
        'Interaction preview',
        'Interaction preview · InterMED · Development',
      );
    } finally {
      await server.close();
    }
  });

  test('unavailable fallback route is accessible, responsive and touch-ready', async ({
    page,
  }, testInfo) => {
    test.slow();
    const server = await productionServer();
    try {
      await gotoRoute(page, server.url, '/unavailable');
      await auditRoute(
        page,
        testInfo,
        'unavailable',
        'Page unavailable',
        'Page unavailable · InterMED · Development',
      );
    } finally {
      await server.close();
    }
  });
});
