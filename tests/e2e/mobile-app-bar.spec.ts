import { test, expect, type Page } from './helpers/test';
import { fillerTasks, seedLocalBoard, seedNewDayBoard, SEED_TASKS } from './helpers/seed';
import { expectContrast } from './helpers/contrast';
import { activeColumnPage, finger, pickUp, showColumnPage } from './helpers/dnd';
import { appNav, dayCloseCta, moreButton, morePanel, openMore } from './helpers/appNav';
import { installTauriStub } from './helpers/tauriStub';

/**
 * Issue #470 (ADR 017), replacing the #37/#220 action dock and column tabs: at 390px the app bar floats centred at the
 * bottom (the brand, one pill with the two places, a round ⋯ pill), above the safe-area inset, with >=44px hit areas
 * on every column page, and the pages reserve `--phone-bar-offset` for it. Desktop keeps the bar on top and the
 * Tag-abschließen CTA in the Erledigt column.
 */
/** Gap between the sticky Erledigt CTA and the phone bar: footer padding 1rem + the bar's own 0.75rem air, with slack */
const GAP_ABOVE_BAR_MAX = 36;
const bar = (page: Page) => page.locator('[data-app-nav] .app-nav-pill');

/** Opens the board and waits for a rendered card, so the layout reads below see a settled page. A `?seed=` URL reloads once without the param: wait for that too. */
async function openBoard(page: Page, url = '/tasks') {
  await page.goto(url);
  if (url.includes('seed=')) await expect(page).not.toHaveURL(/seed=/);
  await expect(page.locator('.board .task').first()).toBeVisible();
}

test.describe('Mobile app bar', () => {
  test.beforeEach(async ({ context }) => {
    await seedLocalBoard(context);
  });

  for (const [index, name] of ['Offen', 'Jetzt', 'Erledigt'].entries()) {
    test(`390px: the bar is visible, inside the viewport and >=44px on the ${name} page`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await openBoard(page);
      await showColumnPage(page, index as 0 | 1 | 2);

      const controls = [
        appNav(page).getByRole('link', { name: 'Heute' }),
        appNav(page).getByRole('link', { name: 'Statistik' }),
        moreButton(page),
      ];
      for (const control of controls) {
        await expect(control).toBeVisible();
        const box = (await control.boundingBox())!;
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(390);
        expect(box.y + box.height).toBeLessThanOrEqual(844);
      }
      // No column tabs and no dock any more
      await expect(page.locator('.board-mobile-tabs, .mobile-tab, #board-mobile-dock')).toHaveCount(0);
    });
  }

  test('390px: the Gesehen action and sort control are >=44px tall', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openBoard(page);
    for (const locator of [
      page.locator('#column-done .yesterday-note [data-testid="yesterday-ack"]').first(),
      page.locator('[data-testid="column-sorting-control"] button').first(),
    ]) {
      const box = (await locator.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
  });

  test('390px: the pills float centred at the bottom; --phone-bar-offset equals the padding the pages reserve', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openBoard(page);
    const pill = (await bar(page).boundingBox())!;
    const more = (await moreButton(page).boundingBox())!;
    // No wordmark on a phone (kd#24): the group starts at the pill
    await expect(page.getByTestId('app-nav-brand')).toBeHidden();
    // With the view trigger (#381, #1131) group and trigger are centred together
    const funnel = await page.getByTestId('view-trigger').boundingBox();
    const left = pill.x;
    const right = 390 - (funnel ? funnel.x + funnel.width : more.x + more.width);
    expect(Math.abs(left - right)).toBeLessThanOrEqual(2); // the group is centred
    expect(pill.height).toBeCloseTo(52, 0); // 3.25rem
    expect(Math.abs(pill.y - more.y)).toBeLessThanOrEqual(1); // same row
    // The bar sits 0.75rem above the bottom edge (no safe-area inset in the test browser)
    expect(844 - (pill.y + pill.height)).toBeCloseTo(12, 0);
    // A flat white sheet (kd#176): an opaque fill, never transparent
    // Chromium reports the tint as `color(srgb r g b / a)`, other engines as `rgba(r, g, b, a)`: read the alpha from either
    const background = await bar(page).evaluate(el => getComputedStyle(el).backgroundColor);
    const alpha = Number(background.match(/\/\s*([\d.]+)\s*\)$/)?.[1] ?? background.match(/^rgba\(.*,\s*([\d.]+)\)$/)?.[1] ?? 1);
    expect(background).not.toBe('transparent');
    expect(alpha, `background ${background}`).toBeGreaterThan(0.5);
    const offset = await page.evaluate(() => {
      const probe = document.createElement('div');
      probe.style.cssText = 'position:absolute;height:var(--phone-bar-offset);visibility:hidden';
      document.body.append(probe);
      const h = probe.getBoundingClientRect().height;
      probe.remove();
      return h;
    });
    expect(offset).toBeCloseTo(72, 0); // 4.5rem
    const padding = await page.locator('#column-open').evaluate(el => parseFloat(getComputedStyle(el).paddingBottom));
    expect(padding).toBeCloseTo(offset + 12, 0); // + 0.75rem
    // The bar clears the reserved space: it starts at or below the page's bottom padding edge
    expect(pill.y).toBeGreaterThanOrEqual(844 - offset);
  });

  test('390px: cards keep a 1rem side gutter, the Jetzt card is as wide as the others', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openBoard(page);
    await showColumnPage(page, 0); // the board opens on Jetzt while a task sits there (kd#191)
    const card = (await page.locator('#column-open .task').first().boundingBox())!;
    expect(card.x).toBeGreaterThanOrEqual(16 - 0.5);
    expect(390 - (card.x + card.width)).toBeGreaterThanOrEqual(16 - 0.5);
    // Width cap (#234, #274): 19.25rem = 308px, centred
    expect(card.width).toBeCloseTo(308, 0);
    expect(card.x).toBeCloseTo(390 - (card.x + card.width), 0);
    await showColumnPage(page, 1);
    await page.waitForTimeout(500);
    // The Jetzt card is a regular card again (#394): same width, same height, same text size
    const current = (await page.locator('.task[data-current]').boundingBox())!;
    expect(current.width).toBeCloseTo(308, 0);
    expect(current.x).toBeCloseTo(card.x, 0);
    expect(current.height).toBeCloseTo(card.height, 0);
    const title = await page.locator('.task[data-current]').evaluate(el => getComputedStyle(el.querySelector('.task-title-text')!).fontSize);
    expect(title).not.toBe('24px');
  });

  test('390px: nothing of the add-task entry sticks above the bar; the button is in the Offen header (#248)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openBoard(page);
    await showColumnPage(page, 0);
    await expect(page.locator('#column-open .add-task-button, #column-open [data-add-slot="open"]')).toHaveCount(0);
    const add = (await page.locator('#column-open').getByRole('button', { name: 'Aufgabe hinzufügen' }).boundingBox())!;
    const pill = (await bar(page).boundingBox())!;
    expect(add.y + add.height).toBeLessThanOrEqual(pill.y);
    expect(add.y).toBeLessThan(120);
  });

  test('390px: drag edge arrows sit in the column-header row, not at the thumb zone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openBoard(page);
    await showColumnPage(page, 1);
    await page.waitForTimeout(500);
    const waiting = (await page.locator('#column-waiting .task').first().boundingBox())!;
    await page.mouse.move(waiting.x + waiting.width / 2, waiting.y + waiting.height / 2);
    await page.mouse.down();
    await page.mouse.move(waiting.x + waiting.width / 2 + 10, waiting.y + waiting.height / 2 + 10, { steps: 5 });
    await page.mouse.move(200, 400, { steps: 8 });
    const header = (await page.locator('#column-progress h2').boundingBox())!;
    const headerCentre = header.y + header.height / 2;
    for (const side of ['left', 'right']) {
      const arrow = (await page.locator(`.edge-indicator--${side}`).boundingBox())!;
      expect(Math.abs(arrow.y + arrow.height / 2 - headerCentre)).toBeLessThanOrEqual(4);
      expect(arrow.y + arrow.height).toBeLessThan(844 / 2 - 100);
    }
    // Charging state and the 650ms hold are unchanged
    await page.mouse.move(380, 400, { steps: 8 });
    await expect(page.locator('.edge-indicator--right')).toHaveClass(/edge-indicator--charging/);
    await page.mouse.up();
  });

  test('390px: drag edge arrows follow a scrolled column header and clamp at the top (#231)', async ({ page, context }) => {
    await seedLocalBoard(context, [...SEED_TASKS, ...fillerTasks(12)]);
    await page.setViewportSize({ width: 390, height: 844 });
    await openBoard(page);
    await showColumnPage(page, 0); // the board opens on Jetzt while a task sits there (kd#191)
    const first = (await page.locator('#column-open .task').first().boundingBox())!;
    // Partially scrolled: the arrows move with the header row
    await page.locator('#column-open').evaluate(el => { el.scrollTop = 20; });
    await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2 - 20);
    await page.mouse.down();
    await page.mouse.move(first.x + first.width / 2 + 10, first.y + first.height / 2 - 10, { steps: 5 });
    await page.mouse.move(200, 400, { steps: 8 });
    const header = (await page.locator('#column-open h2').boundingBox())!;
    const left = (await page.locator('.edge-indicator--right').boundingBox())!;
    expect(Math.abs(left.y + left.height / 2 - (header.y + header.height / 2))).toBeLessThanOrEqual(4);
    // Header scrolled away: clamped at 0.5rem (no safe-area inset in the test browser), above the thumb zone
    await page.locator('#column-open').evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect.poll(async () => (await page.locator('.edge-indicator--right').boundingBox())!.y).toBeCloseTo(8, 0);
    const clamped = (await page.locator('.edge-indicator--right').boundingBox())!;
    expect(clamped.y + clamped.height).toBeLessThan(844 / 2 - 100);
    await page.mouse.up();
  });

  test('the sort button is the round icon button of the title row: 44px on a phone, 32px on desktop (#1266)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openBoard(page, '/tasks?seed=local');
    const trigger = page.locator('[data-testid="column-sorting-control"] button').first();
    await expect(trigger).toHaveAttribute('data-round', 'md');
    await expect.poll(async () => (await trigger.boundingBox())?.width).toBe(44);
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect.poll(async () => (await trigger.boundingBox())?.width).toBe(32);
    expect((await trigger.boundingBox())!.height).toBe(32);
  });

  test('390px: the Erledigt CTA ends the list at the cards\' width (#297), above the bar, and the last card is never covered', async ({ page, context }) => {
    await seedLocalBoard(context, [...SEED_TASKS, ...fillerTasks(10, 3)]);
    await page.setViewportSize({ width: 390, height: 844 });
    await openBoard(page);
    await showColumnPage(page, 2);
    const cta = dayCloseCta(page);
    const done = page.locator('#column-done');
    // Not sticky: on a long list the CTA is where the list ends, so it starts below the fold and is reached by scrolling
    await expect(page.locator('.column-footer')).toHaveCSS('position', 'static');
    await expect(cta).not.toBeInViewport();
    await done.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect(cta).toBeInViewport({ ratio: 1 });
    const box = (await cta.boundingBox())!;
    const pill = (await bar(page).boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(pill.y);
    // The cards' box: same left edge and width as the last card (#282: it used to stick out ~25 px on each side)
    const last = (await page.locator('#column-done .task').last().boundingBox())!;
    expect(Math.round(box.x)).toBe(Math.round(last.x));
    expect(Math.round(box.width)).toBe(Math.round(last.width));
    // It follows the last card instead of floating above the bar, and rests on the bar's gap: the column page's bottom padding
    // already clears the bar, so a second --phone-bar-offset would lift it by about 72px
    expect(box.y).toBeGreaterThanOrEqual(last.y + last.height);
    expect(pill.y - (box.y + box.height)).toBeLessThanOrEqual(GAP_ABOVE_BAR_MAX);
  });

  test('390px: a swipe still switches the pages, and focus entering an off-screen page makes it active', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openBoard(page);
    await expect(page.locator('.board')).toHaveAttribute('data-mobile-page', '1'); // a task sits in Jetzt (kd#191)
    await showColumnPage(page, 0);
    await expect(page.locator('.board')).toHaveAttribute('data-mobile-page', '0');
    await showColumnPage(page, 1);
    await expect(page.locator('.board')).toHaveAttribute('data-mobile-page', '1');
    await showColumnPage(page, 0);

    // Keyboard path (the tabs were it): focus on a card of the Erledigt page brings that page into view
    await page.locator('#column-done .task-wrapper').first().focus();
    await expect.poll(() => activeColumnPage(page)).toBe(2);
    // The page really is in view: focus must not scroll the clipped container on top of the board's translateX
    expect(await page.locator('.board-container').evaluate(el => el.scrollLeft)).toBe(0);
    await expect(page.locator('#column-done h2')).toBeInViewport({ ratio: 1 }); // after the 320ms slide
    await page.locator('#column-open .task-wrapper').first().focus();
    await expect.poll(() => activeColumnPage(page)).toBe(0);
  });

  test('390px: the bar fades out and takes no pointer while a card is dragged, and returns on drop', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openBoard(page);
    await showColumnPage(page, 0); // the board opens on Jetzt while a task sits there (kd#191)
    const nav = appNav(page);
    // The pills fade, never .app-nav itself: opacity < 1 on an ancestor makes it a Backdrop Root and the blur pops in
    // only at the end of the fade (#631)
    const pills = nav.locator('.app-nav-pill, .app-nav-more');
    await expect(pills.first()).toHaveCSS('opacity', '1');
    await pickUp(page, page.locator('#column-open .task-wrapper').first());
    for (const pill of await pills.all()) await expect(pill).toHaveCSS('opacity', '0');
    await expect(nav).toHaveCSS('opacity', '1');
    expect(await nav.evaluate(el => getComputedStyle(el, '::before').opacity)).toBe('0');
    expect(await nav.locator('.app-nav-group').evaluate(el => getComputedStyle(el).pointerEvents)).toBe('none');
    await page.keyboard.press('Escape');
    await page.mouse.up();
    for (const pill of await pills.all()) await expect(pill).toHaveCSS('opacity', '1');
    await expect(nav).toHaveCSS('opacity', '1');
  });

  test('390px: the bar never swipes the board when a touch starts on it', async ({ page, context }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openBoard(page);
    await showColumnPage(page, 0); // the board opens on Jetzt while a task sits there (kd#191)
    const touch = finger(await context.newCDPSession(page), page);
    const pill = (await bar(page).boundingBox())!;
    await touch.start(pill.x + 60, pill.y + pill.height / 2);
    await touch.moveTo(pill.x - 30, pill.y + pill.height / 2, 10);
    await touch.end();
    await expect(page.locator('.board')).toHaveAttribute('data-mobile-page', '0');
  });

  test('desktop: the bar is on top, the Mehr panel replaces the dock, the CTA sits in the Erledigt column', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openBoard(page);
    await expect(page.locator('#board-mobile-dock')).toHaveCount(0);
    const pill = (await bar(page).boundingBox())!;
    expect(pill.y).toBeLessThan(16);
    expect(pill.height).toBeCloseTo(36, 0); // 2.25rem
    const cta = (await dayCloseCta(page).boundingBox())!;
    const done = (await page.locator('#column-done').boundingBox())!;
    expect(cta.x).toBeGreaterThanOrEqual(done.x);
    expect(cta.x + cta.width).toBeLessThanOrEqual(done.x + done.width);
    expect(cta.height).toBeGreaterThanOrEqual(36);
    // No document scrollbar from the bar alone
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight)).toBe(true);
    await openMore(page);
  });

  test('desktop: the sticky CTA is painted above the cards of a long Erledigt list and stays in the viewport', async ({ page, context }) => {
    await seedLocalBoard(context, [...SEED_TASKS, ...fillerTasks(8, 3)]);
    await page.setViewportSize({ width: 1280, height: 800 });
    await openBoard(page);
    const cta = dayCloseCta(page);
    await expect(cta).toBeInViewport({ ratio: 1 });
    const box = (await cta.boundingBox())!;
    // The element at the CTA's centre is the CTA itself (not a card covering it)
    const topmost = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-testid]')?.getAttribute('data-testid') ?? null, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
    expect(topmost).toBe('day-close-cta');
    await page.mouse.wheel(0, 3000);
    await expect(cta).toBeInViewport({ ratio: 1 });
  });

  test('desktop: the CTA is hidden while nothing is done today', async ({ page, context }) => {
    await seedLocalBoard(context, SEED_TASKS.filter(task => task.status !== 3));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/tasks');
    await expect(page.locator('#column-open .task-wrapper').first()).toBeVisible();
    await expect(dayCloseCta(page)).toHaveCount(0);
  });
});

/**
 * Issue #1326: the iOS app draws the bar as the stock tab bar (app-nav.css, `data-platform="ios"`): a liquid-glass
 * capsule with an icon over each label, the selected place tinted with the fill weight of its icon, ⋯ and the view
 * trigger round glass buttons beside it. The iPad's top bar takes the glass with labels only. Android, the web and the
 * Mac keep the flat white pills; e-ink keeps its solid lines. The iOS app is emulated as in native-menu.spec.ts.
 */
test.describe('iOS app tab bar (#1326)', () => {
  const backdrop = (locator: ReturnType<Page['locator']>) =>
    locator.evaluate(el => {
      const style = getComputedStyle(el) as CSSStyleDeclaration & { webkitBackdropFilter?: string };
      return style.backdropFilter || style.webkitBackdropFilter || 'none';
    });
  const places = (page: Page) => page.locator('[data-app-nav] .app-nav-place');

  async function asIOSApp(context: Parameters<typeof seedLocalBoard>[0]) {
    await installTauriStub(context, {});
    // Rust injects the platform before any page script (`kando-platform` in src-tauri/src/lib.rs)
    await context.addInitScript(() => { (window as unknown as { __KANDO_PLATFORM__: string }).__KANDO_PLATFORM__ = 'ios'; });
  }

  test.beforeEach(async ({ context }) => {
    await seedLocalBoard(context);
  });

  test('390px: a glass capsule, an icon over each label, the selected place filled and tinted, round glass buttons beside it', async ({ page, context }) => {
    await asIOSApp(context);
    await page.setViewportSize({ width: 390, height: 844 });
    await openBoard(page);
    await expect(page.locator('html')).toHaveAttribute('data-platform', 'ios');

    for (const target of [bar(page), moreButton(page), page.getByTestId('view-trigger')]) {
      expect(await backdrop(target)).toContain('blur');
    }
    // Translucent, so the page shows through
    const background = await bar(page).evaluate(el => getComputedStyle(el).backgroundColor);
    const alpha = Number(background.match(/\/\s*([\d.]+)\s*\)$/)?.[1] ?? background.match(/^rgba\(.*,\s*([\d.]+)\)$/)?.[1] ?? 1);
    expect(alpha, `background ${background}`).toBeLessThan(1);

    // Alle, Heute, Statistik: each an icon above its label
    await expect(places(page)).toHaveCount(3);
    for (const place of await places(page).all()) {
      const icon = place.locator('.app-nav-place-icon');
      await expect(icon).toBeVisible();
      const [iconBox, placeBox] = [(await icon.boundingBox())!, (await place.boundingBox())!];
      expect(iconBox.height).toBeCloseTo(24, 0);
      // The icon sits in the upper half, the label under it
      expect(iconBox.y + iconBox.height / 2).toBeLessThan(placeBox.y + placeBox.height / 2);
    }
    // Heute is selected: the fill weight, in the primary colour; Alle keeps the regular weight
    const today = page.getByTestId('app-nav-place-board');
    await expect(today).toHaveAttribute('aria-current', 'page');
    await expect(today.locator('.app-nav-place-icon')).toHaveAttribute('data-icon', 'i-ph-kanban-fill');
    await expect(page.getByTestId('app-nav-place-all').locator('.app-nav-place-icon')).toHaveAttribute('data-icon', 'i-ph-list-checks');
    const [todayColor, primary] = await today.evaluate(el => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--ui-primary)';
      document.body.append(probe);
      const colors = [getComputedStyle(el).color, getComputedStyle(probe).color];
      probe.remove();
      return colors;
    });
    expect(todayColor).toBe(primary);
    // The accessible name stays the label (the icon is hidden from assistive tech)
    await expect(today).toHaveAccessibleName('Heute');

    // Capsule, ⋯ and view trigger: one row, as tall as the capsule (54px, #1358 D1), apart, inside the viewport, group centred
    const boxes = await Promise.all([bar(page), moreButton(page), page.getByTestId('view-trigger')].map(async l => (await l.boundingBox())!));
    const [pill, more, trigger] = boxes;
    for (const box of boxes) {
      expect(box.height).toBeCloseTo(54, 0);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
      expect(Math.abs(box.y - pill.y)).toBeLessThanOrEqual(1);
    }
    expect(more.width).toBeCloseTo(54, 0);
    expect(trigger.width).toBeCloseTo(54, 0);
    expect(more.x).toBeGreaterThanOrEqual(pill.x + pill.width);
    expect(trigger.x).toBeGreaterThanOrEqual(more.x + more.width);
    expect(Math.abs(pill.x - (390 - trigger.x - trigger.width))).toBeLessThanOrEqual(2);

    // The pages clear the taller bar: the offset covers the capsule and its room below (no inset in the test browser)
    const offset = await page.evaluate(() => {
      const probe = document.createElement('div');
      probe.style.cssText = 'position:absolute;height:var(--phone-bar-offset);visibility:hidden';
      document.body.append(probe);
      const h = probe.getBoundingClientRect().height;
      probe.remove();
      return h;
    });
    expect(offset).toBeCloseTo(54 + 12 + 8, 0);
    expect(pill.y).toBeGreaterThanOrEqual(844 - offset);
    expect(844 - (pill.y + pill.height)).toBeCloseTo(12, 0);
    // #1337 D1: with the home indicator's 34pt inset the capsule sits the stock 20pt above the edge (the test browser
    // has no inset, so the declared length, read from the style sheet since the computed one has env() resolved to 0, is
    // resolved with 34px put in for it)
    const withInset = await page.evaluate(() => {
      const declared = (rules: CSSRuleList): string => {
        for (const rule of Array.from(rules)) {
          const value = rule instanceof CSSStyleRule ? rule.style.getPropertyValue('--ios-bar-bottom') : '';
          if (value) return value;
          const nested = 'cssRules' in rule ? declared((rule as CSSGroupingRule).cssRules) : '';
          if (nested) return nested;
        }
        return '';
      };
      const raw = Array.from(document.styleSheets).map(sheet => declared(sheet.cssRules)).find(Boolean) ?? '';
      // The minifier may write the fallback as `0` or drop it: replace any spelling, and fail loudly when none is there
      const length = raw.replaceAll(/env\(\s*safe-area-inset-bottom\s*(,[^)]*)?\)/g, '34px');
      if (length === raw) return { raw, h: Number.NaN };
      const probe = document.createElement('div');
      probe.style.cssText = `position:absolute;visibility:hidden;height:${length}`;
      document.body.append(probe);
      const h = probe.getBoundingClientRect().height;
      probe.remove();
      return { raw, h };
    });
    expect(withInset.h, `declared --ios-bar-bottom: ${withInset.raw}`).toBeCloseTo(20, 0);
  });

  /** The veil behind the bar (`.app-nav::before`) as the browser computed it */
  const veilStyle = (page: Page) => appNav(page).evaluate(el => {
    const style = getComputedStyle(el, '::before') as CSSStyleDeclaration & { webkitBackdropFilter?: string, webkitMaskImage?: string };
    return {
      backdrop: style.backdropFilter || style.webkitBackdropFilter || 'none',
      background: style.backgroundImage,
      mask: style.maskImage || style.webkitMaskImage || 'none',
      top: style.top,
      bottom: style.bottom,
      visibility: style.visibility,
    };
  });

  test('#1337: no paper veil behind the bar: the page blurs away, rising 2.5rem above the capsule, hanging below the iPad row', async ({ page, context }) => {
    await asIOSApp(context);
    await page.setViewportSize({ width: 390, height: 844 });
    await openBoard(page);
    const phone = await veilStyle(page);
    expect(phone.backdrop).toContain('blur');
    expect(phone.background).toBe('none');
    expect(phone.mask).toContain('linear-gradient');
    expect(phone.top).toBe('-40px');
    expect(phone.visibility).toBe('visible');

    await page.setViewportSize({ width: 1024, height: 768 });
    await expect.poll(async () => (await veilStyle(page)).bottom).toBe('-28px');
    const ipad = await veilStyle(page);
    expect(ipad.backdrop).toContain('blur');
    expect(ipad.background).toBe('none');
    // WebKit drew the composited blur of a z-index -1 child over the iPad's brand: the blur and the group are ordered
    // layers, the group above (the brand vanished on the simulator before)
    const layers = await appNav(page).evaluate(el => ({
      veil: getComputedStyle(el, '::before').zIndex,
      group: getComputedStyle(el.querySelector('.app-nav-group')!).zIndex,
    }));
    expect(layers).toEqual({ veil: '0', group: '1' });
    await expect(page.getByTestId('app-nav-brand')).toBeVisible();
  });

  test('390px: every label keeps 4.5:1 over the glass on the board', async ({ page, context }) => {
    await asIOSApp(context);
    await page.setViewportSize({ width: 390, height: 844 });
    await openBoard(page);
    for (const id of ['app-nav-place-all', 'app-nav-place-board', 'app-nav-place-statistics']) {
      await expectContrast(page, page.getByTestId(id));
    }
  });

  test('390px: the selected Rückblick label keeps 4.5:1 over the recap photo', async ({ page, context }) => {
    await seedNewDayBoard(context);
    await asIOSApp(context);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/tasks');
    const recap = page.getByTestId('app-nav-place-recap');
    await expect(recap).toHaveAttribute('aria-current', 'page');
    await expect(recap.locator('.app-nav-place-icon')).toHaveAttribute('data-icon', 'i-ph-sun-horizon-fill');
    await expect(page.locator('[data-app-nav]')).not.toHaveAttribute('data-moving', 'true');
    for (const id of ['app-nav-place-recap', 'app-nav-place-statistics']) {
      await expectContrast(page, page.getByTestId(id));
    }
  });

  test('375px on a settings page: four places with the third segment fit, every target >=44px', async ({ page, context }) => {
    await asIOSApp(context);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/settings');
    const third = page.getByTestId('app-nav-place-more');
    await expect(third).toHaveAttribute('aria-current', 'page');
    await expect(third.locator('.app-nav-place-icon')).toHaveAttribute('data-icon', 'i-ph-gear-fill');
    await expect(page.locator('[data-app-nav]')).not.toHaveAttribute('data-moving', 'true');
    const targets = [...await places(page).all(), moreButton(page)];
    expect(targets).toHaveLength(5);
    let right = 0;
    for (const target of targets) {
      const box = (await target.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(375);
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeGreaterThanOrEqual(right - 0.5); // no overlap
      right = box.x + box.width;
    }
    // The label is never clipped inside the third segment
    expect(await third.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  });

  test('iPad width: the top bar is glass with labels only', async ({ page, context }) => {
    await asIOSApp(context);
    await page.setViewportSize({ width: 1024, height: 768 });
    await openBoard(page);
    expect(await backdrop(bar(page))).toContain('blur');
    expect(await backdrop(moreButton(page))).toContain('blur');
    const pill = (await bar(page).boundingBox())!;
    expect(pill.y).toBeLessThan(100); // on top
    await expect(page.locator('[data-app-nav] .app-nav-place-icon').first()).toBeHidden();
    // #1337 D1: the stock iPad tab bar's 44pt for the pill, ⋯ and the view trigger (was the coarse pointer's 52)
    for (const part of [bar(page), moreButton(page), page.getByTestId('view-trigger')]) {
      expect((await part.boundingBox())!.height).toBeCloseTo(44, 0);
    }
    expect((await moreButton(page).boundingBox())!.width).toBeCloseTo(44, 0);
    expect((await page.getByTestId('view-trigger').boundingBox())!.width).toBeCloseTo(44, 0);
  });

  test('e-ink mode in the iOS app: the solid-line look, no glass', async ({ page, context }) => {
    await asIOSApp(context);
    await page.setViewportSize({ width: 390, height: 844 });
    await openBoard(page, '/tasks?eink=1');
    await expect(page.locator('html')).toHaveAttribute('data-eink', /.*/);
    expect(await backdrop(bar(page))).toBe('none');
    expect(await backdrop(moreButton(page))).toBe('none');
    expect(await backdrop(page.getByTestId('view-trigger'))).toBe('none');
    // #1337 leaves e-ink's solid veil as it was: no blur, and it rises the old 1.5rem, not the blur's 2.5rem
    const veil = await veilStyle(page);
    expect(veil.backdrop).toBe('none');
    expect(veil.mask).toBe('none');
    expect(veil.top).toBe('-24px');
  });

  test('outside the iOS app the bar is unchanged: no icons, no glass', async ({ page }) => {
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await openBoard(page);
      await expect(page.locator('html')).not.toHaveAttribute('data-platform', /.+/);
      await expect(page.locator('[data-app-nav] .app-nav-place-icon')).toHaveCount(0);
      expect(await backdrop(bar(page))).toBe('none');
      expect(await backdrop(moreButton(page))).toBe('none');
      // #1337 changes only the iOS veil: here it stays the paper gradient, no blur
      const veil = await veilStyle(page);
      expect(veil.background).toContain('linear-gradient');
      expect(veil.backdrop).toBe('none');
    }
  });
});

/**
 * Issue #1332: in the iOS 26+ app a native layer draws the bar in the system's Liquid Glass from the state the web posts
 * to the `kandoNativeNav` message handler (composables/useNativeNav.ts). No E2E runs native code: these tests stub the
 * handler, assert the posted state per bar state, and drive the native callbacks (`shown`, `tap`) the layer calls.
 * The drawing itself is proven in the simulator (PR's iOS native proof).
 */
test.describe('iOS app native glass bar (#1332)', () => {
  type Posted = {
    visible: boolean, opacity: number, icons: boolean, waiting: boolean, focused: string | null,
    places: { id: string, label: string, icon: string, selected: boolean, box: { x: number, y: number, w: number, h: number } }[],
    more: { id: string, label: string, open: boolean, box: { x: number, y: number, w: number, h: number } } | null,
    view: { id: string, open: boolean } | null,
    veil: { box: { x: number, y: number, w: number, h: number }, fade: number, edge: 'top' | 'bottom', opacity: number, holes: { box: { x: number, y: number, w: number, h: number }, r: number }[] } | null,
  };
  type GlassWindow = Window & { __glassPosts?: Posted[], __kandoNativeNav?: { shown: (veil?: unknown) => void, tap: (id: unknown) => boolean } };

  async function asIOSApp(context: Parameters<typeof seedLocalBoard>[0], { handler = true } = {}) {
    await installTauriStub(context, {});
    await context.addInitScript(() => { (window as unknown as { __KANDO_PLATFORM__: string }).__KANDO_PLATFORM__ = 'ios'; });
    if (handler) await stubHandler(context);
  }
  /** The message handler the native layer adds (WKScriptMessageHandler): every post is kept, parsed */
  async function stubHandler(context: Parameters<typeof seedLocalBoard>[0]) {
    await context.addInitScript(() => {
      const w = window as unknown as GlassWindow & { webkit: unknown };
      w.__glassPosts = [];
      w.webkit = { messageHandlers: { kandoNativeNav: { postMessage: (m: string) => w.__glassPosts!.push(JSON.parse(m)) } } };
    });
  }
  const last = (page: Page) => page.evaluate(() => (window as GlassWindow).__glassPosts?.at(-1) ?? null);
  const lastPost = (page: Page) => expect.poll(() => last(page));
  /** The native layer's first-draw acknowledgement; `veil`: it also drew the blur behind the bar (#1358) */
  const shown = (page: Page, veil?: boolean) => page.evaluate(v => (window as GlassWindow).__kandoNativeNav!.shown(v), veil);
  const veilBackdrop = (page: Page) => appNav(page).evaluate(el => {
    const style = getComputedStyle(el, '::before') as CSSStyleDeclaration & { webkitBackdropFilter?: string };
    return style.backdropFilter || style.webkitBackdropFilter || 'none';
  });
  const tap = (page: Page, id: unknown) => page.evaluate(i => (window as GlassWindow).__kandoNativeNav!.tap(i), id);
  const painted = (page: Page) => bar(page).evaluate(el => getComputedStyle(el).filter);
  const backdrop = (locator: ReturnType<Page['locator']>) =>
    locator.evaluate(el => {
      const style = getComputedStyle(el) as CSSStyleDeclaration & { webkitBackdropFilter?: string };
      return style.backdropFilter || style.webkitBackdropFilter || 'none';
    });

  test.beforeEach(async ({ context }) => {
    await seedLocalBoard(context);
  });

  test('390px: posts the bar; the web bar paints until the first native draw, then stays in place, focusable and named', async ({ page, context }) => {
    await asIOSApp(context);
    await page.setViewportSize({ width: 390, height: 844 });
    await openBoard(page);

    await lastPost(page).toMatchObject({
      visible: true, waiting: true, icons: true,
      places: [
        { id: 'app-nav-place-all', label: 'Alle', icon: 'all', selected: false },
        { id: 'app-nav-place-board', label: 'Heute', icon: 'board', selected: true },
        { id: 'app-nav-place-statistics', label: 'Statistik', icon: 'statistics', selected: false },
      ],
      more: { id: 'app-nav-more', label: 'Mehr', open: false },
      view: { id: 'view-trigger', open: false },
    });
    // Before the layer drew, nothing is hidden: no frame shows no bar
    await expect(page.locator('html')).not.toHaveAttribute('data-native-nav');
    expect(await painted(page)).toBe('none');
    // The posted boxes are the web bar's
    const posted = (await last(page))!;
    const heute = (await page.getByTestId('app-nav-place-board').boundingBox())!;
    expect(posted.places[1]!.box.x).toBeCloseTo(heute.x, 0);
    expect(posted.places[1]!.box.y).toBeCloseTo(heute.y, 0);
    expect(posted.places[1]!.box.w).toBeCloseTo(heute.width, 0);

    await shown(page);
    await expect(page.locator('html')).toHaveAttribute('data-native-nav', '');
    await lastPost(page).toMatchObject({ waiting: false, visible: true });
    // #1337 D2: the blur behind the bar stays the web's under the native glass (it draws above the web view)
    const veil = await appNav(page).evaluate(el => {
      const style = getComputedStyle(el, '::before') as CSSStyleDeclaration & { webkitBackdropFilter?: string };
      return { backdrop: style.backdropFilter || style.webkitBackdropFilter || 'none', visibility: style.visibility, filter: style.filter };
    });
    expect(veil).toEqual({ backdrop: expect.stringContaining('blur'), visibility: 'visible', filter: 'none' });
    for (const part of [bar(page), moreButton(page), page.locator('.app-nav-focus')]) {
      await expect(part).toHaveCSS('filter', 'opacity(0)');
      await expect(part).toHaveCSS('visibility', 'visible');
    }
    // Still the keyboard's and the screen reader's bar: named, current, and reachable by Tab, its focus posted for the ring
    await expect(page.getByTestId('app-nav-place-board')).toHaveAccessibleName('Heute');
    await expect(page.getByTestId('app-nav-place-board')).toHaveAttribute('aria-current', 'page');
    await page.getByTestId('app-nav-place-board').focus();
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('app-nav-place-statistics')).toBeFocused();
    await lastPost(page).toMatchObject({ focused: 'app-nav-place-statistics' });
  });

  test('#1358: the native layer draws the blur at the posted veil box; the CSS blur stops only once it acknowledged it', async ({ page, context }) => {
    await asIOSApp(context);
    await page.setViewportSize({ width: 390, height: 844 });
    await openBoard(page);
    // The veil box: the bar's box, rising 2.5rem above it, fading out at its top
    const nav = (await appNav(page).boundingBox())!;
    await lastPost(page).toMatchObject({ veil: { edge: 'top', fade: 40, opacity: 1 } });
    const posted = (await last(page))!.veil!;
    expect(posted.box.y).toBeCloseTo(nav.y - 40, 0);
    expect(posted.box.h).toBeCloseTo(nav.height + 40, 0);
    expect(posted.box.w).toBeCloseTo(390, 0);
    expect(await veilBackdrop(page)).toContain('blur');

    // An acknowledgement without the blur (an older layer, no filter) keeps the CSS blur
    await shown(page);
    await expect(page.locator('html')).toHaveAttribute('data-native-nav', '');
    await expect(page.locator('html')).not.toHaveAttribute('data-native-veil');
    expect(await veilBackdrop(page)).toContain('blur');

    // With the native blur the CSS one stops painting; the veil keeps its box for the native layer
    await shown(page, true);
    await expect(page.locator('html')).toHaveAttribute('data-native-veil', '');
    await expect.poll(() => veilBackdrop(page)).toBe('none');
    await lastPost(page).toMatchObject({ veil: { edge: 'top', fade: 40 } });

    // A popover above the bar (the Mehr panel) reaching into the veil is left clear of the native blur
    await openMore(page);
    const panel = (await morePanel(page).boundingBox())!;
    await expect.poll(async () => (await last(page))!.veil!.holes.length).toBeGreaterThan(0);
    const hole = (await last(page))!.veil!.holes.find(h => Math.abs(h.box.y + h.box.h - (panel.y + panel.height)) < 2);
    expect(hole, JSON.stringify((await last(page))!.veil!.holes)).toBeTruthy();
    await page.keyboard.press('Escape');
    await expect.poll(async () => (await last(page))!.veil!.holes).toEqual([]);

    // The drag fade reaches the native blur
    await showColumnPage(page, 0);
    await pickUp(page, page.locator('#column-open .task-wrapper').first());
    await lastPost(page).toMatchObject({ veil: { opacity: 0 } });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await lastPost(page).toMatchObject({ veil: { opacity: 1 } });

    // iPad width: the brand shares the row with the bar, and a native blur over the web view would blur it away: no
    // native veil, the CSS blur paints again (#1358 D3)
    await page.setViewportSize({ width: 1024, height: 768 });
    await lastPost(page).toMatchObject({ veil: null });
    await expect(page.locator('html')).not.toHaveAttribute('data-native-veil');
    expect(await veilBackdrop(page)).toContain('blur');
    await expect(page.getByTestId('app-nav-brand')).toBeVisible();
  });

  test('#1358: e-ink drops the native blur and the CSS one is back', async ({ page, context }) => {
    await asIOSApp(context);
    await page.setViewportSize({ width: 390, height: 844 });
    await openBoard(page);
    await lastPost(page).toMatchObject({ visible: true });
    await shown(page, true);
    await expect(page.locator('html')).toHaveAttribute('data-native-veil', '');
    await page.evaluate(() => document.documentElement.setAttribute('data-eink', ''));
    await expect(page.locator('html')).not.toHaveAttribute('data-native-veil');
    await expect(page.locator('html')).not.toHaveAttribute('data-native-nav');
    await lastPost(page).toMatchObject({ visible: false, veil: null });
  });

  test('390px: a native tap does what the same tap on the web bar does: route, Mehr panel above ⋯, view panel', async ({ page, context }) => {
    await asIOSApp(context);
    await page.setViewportSize({ width: 390, height: 844 });
    await openBoard(page);
    await lastPost(page).toMatchObject({ visible: true });
    await shown(page);

    expect(await tap(page, 'app-nav-more')).toBe(true);
    const panel = page.getByTestId('more-panel');
    await expect(panel).toBeVisible();
    await lastPost(page).toMatchObject({ more: { open: true }, visible: true });
    const [panelBox, moreBox] = [(await panel.boundingBox())!, (await moreButton(page).boundingBox())!];
    expect(panelBox.y + panelBox.height).toBeLessThanOrEqual(moreBox.y);
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await lastPost(page).toMatchObject({ more: { open: false } });

    expect(await tap(page, 'view-trigger')).toBe(true);
    await expect(page.getByTestId('view-trigger')).toHaveAttribute('aria-expanded', 'true');
    await lastPost(page).toMatchObject({ view: { open: true } });
    await page.keyboard.press('Escape');

    expect(await tap(page, 'app-nav-place-statistics')).toBe(true);
    await expect(page).toHaveURL(/\/statistics$/);
    await lastPost(page).toMatchObject({
      places: [{ id: 'app-nav-place-all' }, { id: 'app-nav-place-board', selected: false }, { id: 'app-nav-place-statistics', selected: true }],
      view: null,
    });
    // Only what the last state named: the pill itself, a stale place, anything not a string do nothing
    expect(await tap(page, 'app-nav-pill')).toBe(false);
    expect(await tap(page, 'app-nav-place-recap')).toBe(false);
    expect(await tap(page, { id: 'app-nav-more' })).toBe(false);
    await expect(page).toHaveURL(/\/statistics$/);
  });

  test('390px: a sheet hides the native bar and it is back when the sheet closes', async ({ page, context }) => {
    await asIOSApp(context);
    await page.setViewportSize({ width: 390, height: 844 });
    await openBoard(page);
    await shown(page);
    await showColumnPage(page, 0);
    await page.locator('#column-open .task-wrapper').first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await lastPost(page).toMatchObject({ visible: false });
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await lastPost(page).toMatchObject({ visible: true });
  });

  test('390px: the drag fade reaches the native bar and it returns on drop', async ({ page, context }) => {
    await asIOSApp(context);
    await page.setViewportSize({ width: 390, height: 844 });
    await openBoard(page);
    await shown(page);
    await showColumnPage(page, 0);
    await lastPost(page).toMatchObject({ opacity: 1 });
    await pickUp(page, page.locator('#column-open .task-wrapper').first());
    await lastPost(page).toMatchObject({ opacity: 0 });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await lastPost(page).toMatchObject({ opacity: 1 });
  });

  test('390px: Rückblick and the third segment reach the native bar', async ({ page, context }) => {
    await seedNewDayBoard(context);
    await asIOSApp(context);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/tasks');
    await lastPost(page).toMatchObject({
      places: [{ id: 'app-nav-place-recap', icon: 'recap', selected: true }, { id: 'app-nav-place-statistics', selected: false }],
    });

    await page.goto('/settings');
    await lastPost(page).toMatchObject({
      places: [{ id: 'app-nav-place-all' }, { id: 'app-nav-place-board' }, { id: 'app-nav-place-statistics' }, { id: 'app-nav-place-more', label: 'Einstellungen', icon: 'settings', selected: true }],
    });
  });

  test('iPad width: the top bar is posted with labels only', async ({ page, context }) => {
    await asIOSApp(context);
    await page.setViewportSize({ width: 1024, height: 768 });
    await openBoard(page);
    await lastPost(page).toMatchObject({ visible: true, icons: false });
    const posted = (await last(page))!;
    expect(posted.places[0]!.box.y).toBeLessThan(100);
  });

  test('390px: without the message handler (iOS before 26, a failed layer) the iOS bar is unchanged', async ({ page, context }) => {
    // iOS app, iOS before 26 or a layer that failed: no handler, nothing posted, nothing hidden
    await asIOSApp(context, { handler: false });
    await page.setViewportSize({ width: 390, height: 844 });
    await openBoard(page);
    await expect(page.locator('html')).not.toHaveAttribute('data-native-nav');
    expect(await painted(page)).toBe('none');
    expect(await backdrop(bar(page))).toContain('blur');
    expect(await page.evaluate(() => (window as GlassWindow).__glassPosts)).toBeUndefined();
  });

  test('outside the iOS app a message handler changes nothing', async ({ page, context }) => {
    await stubHandler(context);
    await page.setViewportSize({ width: 390, height: 844 });
    await openBoard(page);
    await expect(appNav(page)).toBeVisible();
    expect(await page.evaluate(() => (window as GlassWindow).__glassPosts)).toEqual([]);
    expect(await page.evaluate(() => '__kandoNativeNav' in window)).toBe(false);
    expect(await painted(page)).toBe('none');
  });

  test('e-ink mode in the iOS app keeps the web bar even with the handler', async ({ page, context }) => {
    await asIOSApp(context);
    await page.setViewportSize({ width: 390, height: 844 });
    await openBoard(page, '/tasks?eink=1');
    await expect(page.locator('html')).toHaveAttribute('data-eink', /.*/);
    await lastPost(page).toMatchObject({ visible: false });
    await shown(page);
    await expect(page.locator('html')).not.toHaveAttribute('data-native-nav');
    expect(await painted(page)).toBe('none');
  });
});
