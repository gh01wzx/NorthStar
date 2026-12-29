import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { Browser, Locator, Page } from 'playwright-core';
import { emptyAnswers } from '../src/shared/book.ts';
import { addDays, localDay } from '../src/shared/calendar.ts';
import type { InterfaceSettings } from '../src/shared/interface.ts';
import { translate } from '../src/shared/translate.ts';
import { startWorkspaceServer } from '../src/workspace/server.ts';
import { openWorkspaceStore } from '../src/workspace/store.ts';

const FULL = { width: 1120, height: 840 }, SMALL = { width: 800, height: 640 };

async function change(page: Page, value: Partial<InterfaceSettings>): Promise<void> {
  await page.evaluate(async value => {
    const current = await (await fetch('/api/interface')).json() as object;
    await fetch('/api/interface', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...current, ...value }) });
  }, value);
  await reload(page);
}
async function reload(page: Page): Promise<void> {
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('.day-list > li').first().waitFor();
}
const dialog = (page: Page) => page.locator('dialog[open]');
async function closeDialog(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await dialog(page).waitFor({ state: 'hidden' });
}
// Waits for the opening animation, then compares the element with the window.
async function insideWindow(page: Page, selector: string, name: string): Promise<void> {
  await page.waitForTimeout(450);
  const box = await page.locator(selector).last().evaluate(element => {
    const { top, bottom, left, right } = element.getBoundingClientRect();
    return { top, bottom, left, right, width: innerWidth, height: innerHeight };
  });
  assert.ok(box.top >= 0 && box.left >= 0 && box.bottom <= box.height + .5 && box.right <= box.width + .5, `${name} is outside the window: ${JSON.stringify(box)}`);
}

// Settings and the buttons of each window stay reachable without scrolling the page.
async function exerciseSizes(page: Page): Promise<void> {
  for (const size of ['standard', 'large'] as const) {
    await change(page, { size });
    for (const viewport of [FULL, SMALL]) {
      await page.setViewportSize(viewport);
      const at = `at ${size}, ${viewport.width} by ${viewport.height}`;
      await insideWindow(page, '#workspace-settings', 'Settings ' + at);
      await page.getByRole('button', { name: 'New habit', exact: true }).click();
      await insideWindow(page, 'dialog[open]', 'New habit ' + at);
      await insideWindow(page, 'dialog[open] .sheet-footer button', 'The button of New habit ' + at);
      await closeDialog(page);
      await page.locator('#workspace-settings').click();
      await insideWindow(page, 'dialog[open]', 'The Settings window ' + at);
      await closeDialog(page);
    }
  }
  await change(page, { size: 'standard' });
  await page.setViewportSize(FULL);
}

async function exercisePageTop(page: Page): Promise<void> {
  const nav = (name: string) => page.locator('nav .nav-item', { hasText: name }).first();
  for (const name of ['Later', 'Today']) {
    await page.evaluate(() => window.scrollTo(0, 900));
    assert.ok(await page.evaluate(() => window.scrollY) > 500, 'The page before ' + name + ' is long enough to scroll.');
    await nav(name).click();
    await page.getByRole('heading', { level: 1, name, exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.scrollY), 0, name + ' opens at its top.');
  }
}

// The finished card leaves the list at once, so the page never grows past its size before or after.
// The animation needs one empty style element. Any other inline style stays blocked.
async function exerciseFinish(page: Page): Promise<void> {
  const blocked: string[] = [];
  // Edge and Chrome also report a missing /favicon.ico there, which is not about styles.
  page.on('console', message => { if (/Content Security Policy/i.test(message.text())) blocked.push(message.text()); });
  const heights = page.evaluate(() => new Promise<number[]>(resolve => {
    const start = performance.now(), found: number[] = [];
    const look = () => {
      found.push(document.documentElement.scrollHeight);
      if (performance.now() - start < 1500) requestAnimationFrame(look); else resolve(found);
    };
    look();
  }));
  await page.locator('.day-card-end button', { hasText: /^Done$/ }).first().click();
  await page.getByText('Tasks completed today').waitFor();
  const seen = await heights, limit = Math.max(seen[0]!, seen.at(-1)!);
  assert.deepEqual(blocked, [], 'The page reports no blocked styles.');
  assert.ok(Math.max(...seen) <= limit + 2, `The page grew to ${Math.max(...seen)} while a task was finished; before ${seen[0]}, after ${seen.at(-1)}.`);
  const refused = await page.evaluate(() => {
    const style = document.createElement('style');
    style.textContent = 'body { outline: 1px solid red; }';
    document.head.append(style);
    const sheet = style.sheet;
    style.remove();
    return sheet === null;
  });
  assert.equal(refused, true, 'An inline style with content is still blocked.');
}

async function visibleAlert(page: Page): Promise<string> {
  const alert = dialog(page).getByRole('alert');
  await alert.waitFor();
  await page.waitForTimeout(100);
  const place = await alert.evaluate(element => {
    const box = element.getBoundingClientRect(), pane = element.closest('.dialog-body')!.getBoundingClientRect();
    return { top: box.top, bottom: box.bottom, from: pane.top, to: pane.bottom };
  });
  assert.ok(place.top >= place.from && place.bottom <= place.to, 'The message is out of sight: ' + JSON.stringify(place));
  return alert.innerText();
}

// A save that fails says so where the owner is looking, and nothing looks saved that is not.
async function exerciseFailedSettings(page: Page): Promise<void> {
  const refuse = (url: string) => page.route(url, route => route.request().method() === 'POST'
    ? route.fulfill({ status: 500, json: { error: 'Could not save local data. Check disk space and try again.' } }) : route.fallback());
  await refuse('**/api/interface'); await refuse('**/api/care/**');
  try {
    await page.locator('#workspace-settings').click();
    const motion = dialog(page).getByLabel('Reduce motion', { exact: true });
    await motion.click();
    assert.match(await visibleAlert(page), /Could not save/);
    assert.equal(await motion.isChecked(), false, 'A setting that was not saved goes back.');
    await page.locator('#settings-tab-data').click();
    await dialog(page).getByRole('button', { name: 'Back up now', exact: true }).click();
    assert.match(await visibleAlert(page), /Could not save local data/);
    await page.locator('#settings-tab-reminders').click();
    assert.equal(await dialog(page).getByRole('alert').count(), 0, 'The message stays with the button it belongs to.');
    await closeDialog(page);
  } finally { await page.unroute('**/api/interface'); await page.unroute('**/api/care/**'); }
}

// Without an answer the page says what happened, once, in the chosen language, and Retry brings everything back.
async function exerciseNoAnswer(page: Page): Promise<void> {
  for (const language of ['en', 'zh-CN'] as const) {
    await change(page, { language });
    const lost = (url: URL) => ['/api/tasks', '/api/personal'].includes(url.pathname);
    await page.route(lost, route => route.abort());
    await page.reload({ waitUntil: 'domcontentloaded' });
    const alert = page.getByRole('alert');
    await alert.first().waitFor();
    await page.waitForTimeout(300);
    const texts = await alert.allInnerTexts();
    assert.equal(texts.length, 1, 'One message, not one for each part: ' + texts.join(' | '));
    assert.ok(texts[0]!.includes(translate(language, 'NorthStar did not answer. Try again, and restart NorthStar if it keeps happening.')), texts[0]);
    await page.unroute(lost);
    await alert.getByRole('button').click();
    await page.locator('.day-list > li').first().waitFor();
    await page.locator('.day-top').waitFor();
    assert.equal(await alert.count(), 0);
  }
  await change(page, { language: 'en' });
}

// The buttons of a page stand in one row at its top right, at every size and in both languages.
async function exercisePageButtons(page: Page): Promise<void> {
  const workspace = (index: number) => page.locator('.workspace-nav button').nth(index).click();
  const wrong: string[] = [];
  const oneRow = async (name: string, count: number) => {
    const buttons = page.locator('.page-header .header-actions button');
    await buttons.nth(count - 1).waitFor();
    const tops = await buttons.evaluateAll(all => all.map(button => Math.round(button.getBoundingClientRect().top)));
    if (tops.length !== count || new Set(tops).size !== 1) wrong.push(name + ': ' + tops.join(', '));
  };
  for (const language of ['en', 'zh-CN'] as const) for (const size of ['standard', 'large'] as const) {
    await change(page, { language, size });
    await oneRow(`Today, ${language}, ${size}`, 2);
    await workspace(1);
    await page.locator('.home-card').first().click();
    await oneRow(`A project, ${language}, ${size}`, 3);
    await workspace(0);
  }
  await change(page, { language: 'en', size: 'standard' });
  assert.deepEqual(wrong, []);
}

// The page is light or dark by its setting, or as the system is, also when the system changes while it is open.
async function exerciseAppearance(page: Page): Promise<void> {
  const theme = () => page.evaluate(() => {
    const root = document.documentElement, body = getComputedStyle(document.body).backgroundColor.match(/\d+/g)!.map(Number);
    const bar = document.querySelector<HTMLMetaElement>('meta[name=theme-color]')!.content;
    return { name: root.dataset.theme, controls: getComputedStyle(root).colorScheme, dark: body.every(part => part < 128), same: bar === '#' + body.map(part => part.toString(16).padStart(2, '0')).join('') };
  });
  const expected = (name: 'light' | 'dark') => ({ name, controls: name, dark: name === 'dark', same: true });
  try {
    for (const system of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: system });
      for (const appearance of ['system', 'light', 'dark'] as const) {
        await change(page, { appearance });
        assert.deepEqual(await theme(), expected(appearance === 'system' ? system : appearance), `${appearance} on a ${system} system`);
      }
    }
    // Chosen in Settings, it shows at once.
    await page.locator('#workspace-settings').click();
    await page.locator('#settings-appearance').selectOption('system');
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    await closeDialog(page);
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
    assert.deepEqual(await theme(), expected('dark'), 'The system turned dark.');
  } finally {
    await page.emulateMedia({ colorScheme: null });
    await change(page, { appearance: 'system' });
  }
}

// Every window has one shape and timing, and so has every switch.
async function exerciseOneLook(page: Page): Promise<void> {
  const look = (selector: string, names: string[]) => page.locator(selector).first().evaluate((element, names) => {
    const style = getComputedStyle(element);
    return names.map(name => name + ': ' + style.getPropertyValue(name)).join('; ');
  }, names);
  const shape = ['border-radius', 'background-color', 'background-image', 'box-shadow', 'border', 'backdrop-filter', 'transition'];
  const heading = ['font-size', 'font-weight', 'line-height', 'text-align', 'letter-spacing'];
  const track = ['border-radius', 'background-color', 'padding'], choice = ['border-radius', 'font-size', 'font-weight', 'min-height'], chosen = ['background-color', 'box-shadow', 'color'];
  const switches = [[await look('.workspace-nav', track), await look('.workspace-nav button', choice), await look('.workspace-nav [aria-current]', chosen)]];
  const windows: string[][] = [];
  const window = async () => { await dialog(page).waitFor(); windows.push([await look('dialog[open]', shape), await look('dialog[open] h2', heading)]); };
  await page.getByRole('button', { name: 'New task', exact: true }).click();
  await window();
  switches.push([await look('.segmented', track), await look('.segmented label', choice), await look('.segmented .selected', chosen)]);
  await closeDialog(page);
  await page.locator('#workspace-settings').click();
  await window();
  await closeDialog(page);
  await page.locator('nav .nav-item', { hasText: 'Reviews' }).first().click();
  await page.locator('.segments').first().waitFor();
    await page.waitForTimeout(400);
  switches.push([await look('.segments', track), await look('.segments button', choice), await look('.segments [aria-pressed=true]', chosen)]);
  await page.locator('.workspace-nav button').nth(1).click();
  await page.locator('.new-project-link').click();
  await window();
  await closeDialog(page);
  await page.locator('.workspace-nav button').first().click();
  await page.locator('nav .nav-item', { hasText: 'Today' }).first().click();
  assert.deepEqual(windows, windows.map(() => windows[0]), 'All windows look the same.');
  assert.deepEqual(switches, switches.map(() => switches[0]), 'All switches look the same.');
  assert.equal(await look('html', ['scrollbar-gutter']), 'scrollbar-gutter: stable', 'A scroll bar does not move the page.');
}

// Reads which font files draw the text, not which ones the style sheet asks for.
async function exerciseFonts(page: Page): Promise<void> {
  const session = await page.context().newCDPSession(page);
  const fonts = async (selector: string) => {
    const { root } = await session.send('DOM.getDocument');
    const { nodeId } = await session.send('DOM.querySelector', { nodeId: root.nodeId, selector });
    return (await session.send('CSS.getPlatformFontsForNode', { nodeId })).fonts;
  };
  try {
    await session.send('DOM.enable'); await session.send('CSS.enable');
    const expected = process.platform === 'win32' ? { en: /^Segoe UI/, 'zh-CN': /^Microsoft YaHei/ } : { en: /./, 'zh-CN': /./ };
    for (const language of ['en', 'zh-CN'] as const) {
      await change(page, { language });
      const drawn = await fonts('h1');
      assert.ok(drawn.length > 0 && drawn.every(font => !font.isCustomFont && expected[language].test(font.familyName)), language + ': ' + JSON.stringify(drawn));
    }
  } finally { await session.detach(); await change(page, { language: 'en' }); }
}

// Answers of one address come late while something is tried. Returns how many changes were sent there.
async function slowly(page: Page, url: string, method: 'GET' | 'POST', wait: number, action: () => Promise<void>): Promise<number> {
  let sent = 0;
  await page.route(url, async route => {
    if (route.request().method() !== method) return route.fallback();
    sent++;
    await page.waitForTimeout(wait).catch(() => {});
    // The check may have ended meanwhile.
    await route.fallback().catch(() => {});
  });
  try { await action(); } finally { await page.unroute(url); }
  return sent;
}

// Follows a window from frame to frame while something happens: whether it fades, and where it and
// its parts are.
async function frames(page: Page, selector: string, action: () => Promise<unknown>): Promise<{ fades: boolean; layout: string }[]> {
  const seen = page.evaluate(selector => new Promise<{ fades: boolean; layout: string }[]>(done => {
    const rows: { fades: boolean; layout: string }[] = [], start = performance.now();
    const look = () => {
      const element = document.querySelector<HTMLDialogElement>(selector);
      if (element?.offsetHeight) rows.push({ fades: !element.open && element.getAnimations().length > 0,
        layout: [element.offsetTop, element.offsetHeight, ...[...element.children].map(part => (part as HTMLElement).offsetHeight)].join() });
      if (performance.now() - start < 700) requestAnimationFrame(look); else done(rows);
    };
    look();
  }), selector);
  await action();
  return seen;
}

// Every window fades out with its content still in it, takes no more clicks meanwhile, and gives the
// keyboard back at once.
async function exerciseClosing(page: Page): Promise<void> {
  const nav = (name: string) => page.locator('.workspace-nav').getByRole('button', { name, exact: true });
  const windows: Record<string, { open(): Promise<void>; selector: string }> = {
    'New task': { selector: 'dialog.sheet:has(form)', open: () => page.getByRole('button', { name: 'New task', exact: true }).click() },
    'Close the day': { selector: 'dialog[aria-labelledby=close-day-title]', open: () => page.locator('.day-end').getByRole('button', { name: 'Close the day', exact: true }).click() },
    Settings: { selector: '.settings-dialog', open: () => page.locator('#workspace-settings').click() },
    'New project': { selector: '.project-dialog', open: async () => { await nav('Projects').click(); await page.getByRole('main').getByRole('button', { name: 'New project', exact: true }).click(); } },
    'The whole path': { selector: '.project-dialog', open: async () => { await page.locator('.home-card').first().click(); await page.getByRole('button', { name: 'The whole path', exact: true }).click(); } },
  };
  for (const [name, { open, selector }] of Object.entries(windows)) {
    await open();
    await page.waitForTimeout(450);
    let focus = '';
    const rows = await frames(page, selector, async () => {
      await page.keyboard.press('Escape');
      focus = await page.evaluate(() => document.activeElement?.closest('dialog') ? 'inside' : 'outside');
    });
    assert.ok(rows.some(row => row.fades), name + ' closes without fading.');
    assert.deepEqual([...new Set(rows.map(row => row.layout))], [rows[0]!.layout], name + ' changes while it closes.');
    await page.locator(selector).first().waitFor({ state: 'hidden', timeout: 2000 });
    assert.equal(focus, 'outside', name + ' keeps the keyboard.');
  }
  await nav('Personal').click();
  await page.locator('.day-list > li').first().waitFor();
  // A window that opens again while the last one still fades starts anew.
  await nav('Projects').click();
  const add = page.getByRole('main').getByRole('button', { name: 'New project', exact: true });
  await add.click();
  await dialog(page).getByRole('textbox').fill('Not wanted');
  await page.keyboard.press('Escape');
  await add.click();
  assert.equal(await dialog(page).getByRole('textbox').inputValue(), '');
  await closeDialog(page);
  await nav('Personal').click();
  await page.locator('.day-list > li').first().waitFor();
}

// The page before stays until the next one has something to show, then one fades into the other.
async function exerciseTurning(page: Page): Promise<void> {
  await slowly(page, '**/api/actions', 'GET', 60, async () => {
    const turned = page.evaluate(() => new Promise<{ blank: number; faded: boolean }>(done => {
      let blank = 0, faded = false;
      const start = performance.now(), look = () => {
        if (document.querySelector('.project-main') && !document.querySelector('.home-card')) blank++;
        faded ||= document.getAnimations().some(animation => (animation.effect as KeyframeEffect).pseudoElement?.startsWith('::view-transition-new'));
        if (performance.now() - start < 700) requestAnimationFrame(look); else done({ blank, faded });
      };
      look();
    }));
    await page.locator('.workspace-nav').getByRole('button', { name: 'Projects', exact: true }).click();
    assert.deepEqual(await turned, { blank: 0, faded: true });
  });
  await page.locator('.workspace-nav').getByRole('button', { name: 'Personal', exact: true }).click();
  await page.locator('.day-list > li').first().waitFor();
  // A click while pages turn is not lost, however soon it comes.
  await page.waitForTimeout(400);
  const press = async (name: string) => {
    const box = (await page.locator('nav .nav-item', { hasText: name }).first().boundingBox())!;
    return () => page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  };
  const [today, later, rewards] = [await press('Today'), await press('Later'), await press('Rewards')];
  for (const gap of [0, 30, 80, 150]) {
    await later();
    await page.waitForTimeout(gap);
    await rewards();
    await page.getByRole('heading', { level: 1, name: 'Rewards', exact: true }).waitFor({ timeout: 2000 });
    await page.waitForTimeout(400);
    await today();
    await page.locator('.day-list > li').first().waitFor();
    await page.waitForTimeout(400);
  }
}

// What takes longer shows the outline of a page, but not before a moment has passed.
async function exerciseLoading(page: Page): Promise<void> {
  await page.locator('.workspace-nav').getByRole('button', { name: 'Projects', exact: true }).click();
  await page.locator('.home-card').first().waitFor();
  await slowly(page, '**/api/tasks', 'GET', 900, async () => {
    const outline = page.evaluate(() => new Promise<number[]>(done => {
      const start = performance.now(), seen: number[] = [], look = () => {
        const shape = document.querySelector('.loading i');
        if (shape && Number(getComputedStyle(shape).opacity) > 0) seen.push(performance.now() - start);
        if (performance.now() - start < 1000) requestAnimationFrame(look); else done(seen);
      };
      look();
    }));
    await page.locator('.workspace-nav').getByRole('button', { name: 'Personal', exact: true }).click();
    const seen = await outline;
    assert.ok(seen.length > 5 && seen[0]! > 200, 'The outline shows after a moment: ' + String(seen[0]));
  });
  await page.locator('.day-list > li').first().waitFor();
  assert.equal(await page.locator('.loading').count(), 0);
}

// While something is saved every control waits, and looks as it did. Only the one that was pressed
// shows that it works, when that takes a while.
async function exerciseSaving(page: Page): Promise<void> {
  const sent = await slowly(page, '**/api/tasks', 'POST', 900, async () => {
    await page.getByLabel('Quick add', { exact: true }).getByRole('textbox').fill('One slow task');
    const add = page.getByLabel('Quick add', { exact: true }).getByRole('button', { name: 'Add', exact: true });
    const state = () => page.evaluate(() => {
      const buttons = [...document.querySelectorAll<HTMLButtonElement>('.shell button')];
      return { off: buttons.filter(button => button.disabled).length, faded: buttons.filter(button => button.disabled && Number(getComputedStyle(button).opacity) < 1).length,
        working: buttons.filter(button => button.getAnimations().some(animation => (animation as CSSAnimation).animationName === 'working' && Number(animation.currentTime) > 0)).map(button => button.textContent) };
    });
    const before = await state();
    await add.dblclick();
    await page.waitForTimeout(150);
    const during = await state();
    assert.ok(during.off > before.off + 5, 'The other buttons wait: ' + JSON.stringify({ before, during }));
    assert.equal(during.faded, before.faded, 'No button fades because something is saved.');
    await page.waitForTimeout(450);
    assert.deepEqual((await state()).working, ['Add']);
    await page.locator('.day-list').getByText('One slow task').first().waitFor();
    assert.deepEqual(await state(), before);
  });
  assert.equal(sent, 1, 'A second click is not a second task.');
}

// Without motion every change shows its result at once, by the system or by the setting, and at once
// after the setting is changed.
async function exerciseStill(page: Page): Promise<void> {
  const walk = async (by: string) => {
    await page.evaluate(() => {
      const moving = new Set<string>(); Object.assign(window, { moving });
      const look = () => {
        for (const animation of document.getAnimations()) {
          const effect = animation.effect as KeyframeEffect;
          if (Number(effect.getTiming().duration) > 20) moving.add((effect.target?.getAttribute('class') ?? effect.target?.tagName ?? '') + (effect.pseudoElement ?? ''));
        }
        requestAnimationFrame(look);
      };
      look();
    });
    await page.locator('.day-card-summary').first().click();
    await page.getByRole('button', { name: 'New task', exact: true }).click();
    await page.waitForTimeout(150);
    await closeDialog(page);
    const counted = page.evaluate(() => new Promise<number>(done => {
      const texts = new Set<string>(), start = performance.now(), look = () => {
        texts.add(document.querySelector('.points-today strong')!.textContent);
        if (performance.now() - start < 700) requestAnimationFrame(look); else done(texts.size);
      };
      look();
    }));
    await page.locator('.day-card-end button', { hasText: /^Done$/ }).first().click();
    assert.ok(await counted <= 2, by + ': the points count up.');
    await page.locator('nav .nav-item', { hasText: 'Later' }).first().click();
    await page.locator('nav .nav-item', { hasText: 'Today' }).first().click();
    await page.locator('.day-list > li').first().waitFor();
    assert.deepEqual(await page.evaluate(() => [...(window as unknown as { moving: Set<string> }).moving]), [], by + ': these still move.');
    assert.equal(await page.evaluate(() => { const probe = document.createElement('div'); probe.className = 'now-track'; document.body.append(probe); const value = getComputedStyle(probe).scrollBehavior; probe.remove(); return value; }), 'auto', by);
  };
  // What moved before may finish.
  await page.waitForFunction(() => document.getAnimations().length === 0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  try { await walk('The system'); } finally { await page.emulateMedia({ reducedMotion: 'no-preference' }); }
  await reload(page);
  await page.locator('#workspace-settings').click();
  const saved = page.waitForResponse(response => response.url().endsWith('/api/interface') && response.request().method() === 'POST');
  await dialog(page).getByLabel('Reduce motion', { exact: true }).check();
  await saved;
  await closeDialog(page);
  await page.waitForTimeout(100);
  await walk('The setting');
  await change(page, { reducedMotion: false });
}

// A task that is taken back before its card is gone can be finished again.
async function exerciseUndo(page: Page): Promise<void> {
  const back = await page.evaluate(async () => {
    const wait = (time: number) => new Promise(resolve => setTimeout(resolve, time));
    const card = document.querySelector<HTMLElement>('.day-card')!, name = card.getAttribute('aria-label')!;
    const done = (within: Element) => within.querySelector<HTMLButtonElement>('.day-card-end .secondary-button')!;
    done(card).click();
    for (let left = 400, undo; left && !(undo = document.querySelector<HTMLButtonElement>('[aria-label="Undo completing ' + name + '"]:not(:disabled)'), undo?.click(), undo); left--) await wait(5);
    await wait(800);
    const again = [...document.querySelectorAll('.day-card')].find(item => item.getAttribute('aria-label') === name)!;
    return { name, off: done(again).disabled, checked: again.classList.contains('checking') };
  });
  assert.deepEqual(back, { name: back.name, off: false, checked: false });
}

// A day is shown in words, never as it is stored.
async function exerciseDays(page: Page): Promise<void> {
  // One finished task, for a line in the history of points.
  await page.locator('.day-card-end button', { hasText: /^Done$/ }).first().click();
  await page.getByRole('status').filter({ hasText: 'Task completed.' }).waitFor();
  const stored: Record<string, string[]> = {};
  const look = async (name: string) => {
    const found = (await page.locator('body').innerText()).match(/\d{4}-\d{2}-\d{2}.*/g);
    if (found) stored[name] = found;
  };
  await look('Today');
  for (const name of ['Later', 'Goals', 'Rewards', 'Reviews']) {
    await page.locator('nav .nav-item', { hasText: name }).click();
    await page.getByRole('heading', { level: 1, name, exact: true }).waitFor();
    if (name === 'Reviews') {
      await page.getByRole('button', { name: 'Points and corrections', exact: true }).click();
      await page.locator('.activity-history .reward-row').first().waitFor();
    }
    await look(name);
  }
  await page.locator('nav .nav-item', { hasText: 'Today' }).click();
  await page.locator('.day-list > li').first().waitFor();
  assert.deepEqual(stored, {}, 'These pages show a day as it is stored.');
}

// Where the keyboard is: the name of what has it, or '' when the page has lost it.
const holder = (page: Page) => page.evaluate(() => {
  const element = document.activeElement;
  if (!element || element === document.body) return '';
  return element.matches('li') ? 'card: ' + element.querySelector('.task-title')?.textContent : element.getAttribute('aria-label') ?? ((element as HTMLInputElement).labels?.[0] ?? element as HTMLElement).innerText.replace(/\s+/g, ' ').trim();
});
// One control of a card finishes its task. The ring does the same for the pointer alone.
async function exerciseOneControl(page: Page): Promise<void> {
  const cards = page.locator('.day-list > li'), titles = await cards.locator('.task-title').allInnerTexts();
  const [first, second] = titles as [string, string], stops: string[] = [];
  await cards.first().focus();
  for (let i = 0; i < 5; i++) { stops.push(await holder(page)); await page.keyboard.press('Tab'); }
  assert.deepEqual(stops, ['card: ' + first, first, 'Focus on ' + first + ' today', 'Complete ' + first, second]);
  await cards.first().locator('.check-ring').click();
  await page.getByRole('status').filter({ hasText: 'Task completed.' }).waitFor();
  const card = cards.filter({ has: page.getByText(first, { exact: true }) });
  await card.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Undo completing ' + first, exact: true }).click();
  await card.waitFor();
}

async function addHabit(page: Page, title: string): Promise<void> {
  assert.equal(await page.evaluate(async draft => (await fetch('/api/recurrences', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft) })).status,
    { title, plannedDate: localDay(new Date()), frequency: 'daily', category: 'habit', mode: 'minutes', unit: 'minutes', plan: { cue: '', identity: '', time: '', place: '', starter: '', bundle: '', rate: 100, target: 20 } }), 201);
  await reload(page);
}
// The keyboard stays with what was pressed. When that is gone, it goes to what opened it, to the next
// thing on the page or to the title of a new page. A mouse moves nothing.
async function exerciseKeyboard(page: Page): Promise<void> {
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true }).first();
  // As somebody who presses Tab until they are there.
  const reach = async (target: Locator) => {
    await page.keyboard.press('Tab');
    await target.focus();
    assert.ok(await target.evaluate(element => element === document.activeElement), 'The keyboard does not reach ' + target);
  };
  // Where the keyboard is after a press. When that has the same name as what was pressed, `result` is what
  // the press changes, so that nothing is read before it is there.
  const press = async (target: Locator, expected: string, result?: Locator, key = 'Enter') => {
    await reach(target);
    const name = await holder(page);
    assert.ok(result || name !== expected, name + ' needs a result to wait for.');
    await page.keyboard.press(key);
    await result?.waitFor();
    let now = '';
    for (const end = Date.now() + 4000; Date.now() < end; await page.waitForTimeout(50)) {
      now = await holder(page);
      if (now === expected && !await page.locator('[data-saving]').count()) break;
    }
    assert.equal(now, expected, 'After ' + name);
  };
  const heading = (name: string) => page.getByRole('heading', { level: 1, name, exact: true });
  const star = (name: string, on: boolean) => press(button('Focus on ' + name + ' today'), 'Focus on ' + name + ' today', page.getByRole('button', { name: 'Focus on ' + name + ' today', exact: true, pressed: on }));
  const cards = page.locator('.day-list > li'), title = (index: number) => cards.nth(index).locator('.task-title').innerText();
  const all = await cards.count(), [first, second, third] = [await title(0), await title(1), await title(2)];
  // The star moves its card to the top and back.
  await star(second, true);
  assert.equal(await title(0), second);
  await star(second, false);
  await press(button('Complete ' + first), 'card: ' + second);
  await press(button('Undo completing ' + first), 'Tasks ' + all);
  // What is typed somewhere else right after that counts.
  await page.getByLabel('Quick add', { exact: true }).getByRole('textbox').fill('Typed at once');
  await page.keyboard.press('Enter');
  await cards.filter({ has: page.getByText('Typed at once', { exact: true }) }).waitFor();
  // A key that is still held does not press what comes next.
  await reach(button('Focus on ' + second + ' today'));
  await page.keyboard.down('Enter');
  await page.locator('[data-saving]').waitFor({ state: 'attached' }).catch(() => {});
  await page.locator('[data-saving]').waitFor({ state: 'detached' });
  await page.waitForTimeout(200);
  for (let i = 0; i < 3; i++) { await page.keyboard.down('Enter'); await page.waitForTimeout(60); }
  await page.keyboard.up('Enter');
  assert.equal(await button('Focus on ' + second + ' today').getAttribute('aria-pressed'), 'true');
  await star(second, false);
  // With the mouse the page keeps nothing pressed, as before.
  const other = cards.filter({ has: page.getByText(third, { exact: true }) });
  await other.locator('.check-ring').click();
  await page.getByRole('status').filter({ hasText: 'Task completed.' }).waitFor();
  await other.waitFor({ state: 'detached' });
  await page.waitForTimeout(200);
  assert.equal(await holder(page), '');
  await button('Undo completing ' + third).click();
  await other.waitFor();
  // A row of Later, and the side bar.
  const later = page.locator('nav .nav-item', { hasText: 'Later' });
  await press(later, (await later.innerText()).replace(/\s+/g, ' ').trim(), heading('Later'));
  const rows = page.locator('.task-list > li'), next = await rows.nth(1).locator('.task-title').innerText();
  await press(rows.nth(0).getByRole('checkbox'), 'card: ' + next, undefined, 'Space');
  // What lets go of the keyboard on purpose does not get it back.
  await reach(button('New task'));
  await page.evaluate(() => { (document.activeElement as HTMLElement).blur(); document.body.append(document.createElement('i')); });
  await page.waitForTimeout(200);
  assert.equal(await holder(page), '');
  await press(button('Projects'), 'Projects', heading('All projects'));
  // A page that was opened from a page starts at its title.
  await press(button('Open A film of twenty minutes'), 'A film of twenty minutes');
  await press(button('Another way it may fail'), 'It may die here');
  await press(button('Cancel'), 'Another way it may fail');
  await press(button('The book'), 'A film of twenty minutes');
  await press(button('Personas'), 'Personas', heading('Personas'));
  await press(button('Personal'), 'Personal', heading('Today'));
  // An amount: the form closes and leaves the keyboard on what opened it.
  await addHabit(page, 'Read');
  await press(button('Record Read'), 'Other amount');
  await press(page.locator('.log-panel .chip').first(), 'Record Read');
  await press(button('Record Read'), 'Other amount');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  assert.equal(await holder(page), 'Record Read');
}

// The color on the screen, in the middle of an element or close to its left edge.
async function colorOf(page: Page, target: Locator, at: 'middle' | 'edge'): Promise<string> {
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  const image = await page.screenshot({ clip: { x: box.x + (at === 'middle' ? box.width / 2 : 5), y: box.y + box.height / 2, width: 1, height: 1 } });
  // A page without rules about its content reads the picture.
  const reader = await page.context().newPage();
  try {
    return await reader.evaluate(async bytes => {
      const picture = await createImageBitmap(new Blob([new Uint8Array(bytes)])), canvas = new OffscreenCanvas(1, 1).getContext('2d')!;
      canvas.drawImage(picture, 0, 0);
      return canvas.getImageData(0, 0, 1, 1).data.join(' ');
    }, [...image]);
  } finally { await reader.close(); }
}
// With the few colors of a contrast theme, what is chosen still differs from what is not, amounts and
// marks are drawn, and a field with the keyboard has a frame.
async function exerciseContrast(page: Page): Promise<void> {
  const nav = (name: string) => page.locator('nav .nav-item', { hasText: name }).first();
  const plain: string[] = [];
  const differ = async (name: string, one: string, other: string, at: 'middle' | 'edge' = 'edge') => {
    if (await colorOf(page, page.locator(one).first(), at) === await colorOf(page, page.locator(other).first(), at)) plain.push(name);
  };
  await page.emulateMedia({ forcedColors: 'active' });
  try {
    await differ('the page', '.nav-item.active', '.nav-item:not(.active)');
    await differ('the workspace', '.workspace-nav [aria-current]', '.workspace-nav button:not([aria-current])');
    await page.getByRole('button', { name: 'New task', exact: true }).click();
    await page.waitForTimeout(450);
    await differ('the kind of task', '.segmented label.selected', '.segmented label:not(.selected)');
    await differ('the points', '.chip.selected', '.chip:not(.selected)');
    if (await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle) !== 'solid') plain.push('the field with the keyboard');
    await closeDialog(page);
    await page.locator('#workspace-settings').click();
    await page.waitForTimeout(450);
    await differ('the part of Settings', '.settings-tabs [aria-selected=true]', '.settings-tabs [aria-selected=false]');
    await closeDialog(page);
    await nav('Reviews').click();
    await page.locator('.segments').first().waitFor();
    await page.waitForTimeout(400);
    // Also while the pointer is on it: its text still stands out.
    await page.locator('.segments [aria-pressed=true]').first().hover();
    await page.waitForTimeout(250);
    const chosen = await page.locator('.segments [aria-pressed=true]').first().evaluate(element => [getComputedStyle(element).backgroundColor, getComputedStyle(element).color]);
    if (chosen[0] === chosen[1] || chosen[1] !== await page.locator('.nav-item.active').evaluate(element => getComputedStyle(element).color)) plain.push('a choice under the pointer');
    await differ('the range of a review', '.segments [aria-pressed=true]', '.segments [aria-pressed=false]');
    // Amounts and marks, drawn beside each other.
    const marks = { meter: ['<b class="meter"><span></span></b>', '<b class="meter"></b>'], bar: ['<b class="week-bars"><b class="bar"><span></span></b></b>', '<b class="week-bars"><b class="bar"></b></b>'],
      'chart bar': ['<b class="bars"><i></i></b>', '<b class="bars"><i data-empty></i></b>'], day: ['<b class="heatmap"><i data-mark="goal"></i></b>', '<b class="heatmap"><i></i></b>'],
      session: ['<b class="dots"><i data-mark="done"></i></b>', '<b class="dots"><i data-mark="missed"></i></b>'], step: ['<b class="step-pips"><i class="done"></i></b>', '<b class="step-pips"><i></i></b>'] };
    await page.evaluate(marks => {
      const place = document.createElement('div');
      place.id = 'marks';
      place.innerHTML = Object.values(marks).flat().join('');
      document.querySelector('main')!.prepend(place);
      const looks = new CSSStyleSheet();
      looks.replaceSync('#marks { display: flex; gap: 30px } #marks > * { flex: none; width: 40px; height: 40px; margin: 0 } #marks .week-bars { display: block } #marks .bars > i { height: 40px }');
      document.adoptedStyleSheets.push(looks);
    }, marks);
    for (const [index, name] of Object.keys(marks).entries()) {
      const mark = (at: number) => '#marks > :nth-child(' + (index * 2 + at) + ')' + ({ meter: '', bar: ' > .bar' }[name] ?? ' > i');
      await differ('a ' + name, mark(1), mark(2), 'middle');
    }
  } finally {
    await page.emulateMedia({ forcedColors: 'none' });
    await reload(page);
  }
  assert.deepEqual(plain, [], 'These do not show in a contrast theme.');
}

// Everything to press is 24 pixels wide and high for the pointer. A label belongs to its box. The dots
// under the timers are that high, and share their width.
async function exerciseTargets(page: Page): Promise<void> {
  const small = () => page.evaluate(() => {
    const found = new Set<string>(), scope = document.querySelector('dialog[open]') ?? document.body;
    for (const control of scope.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], .now-dots i')) {
      const dot = control.matches('i'), label = (control as HTMLInputElement).labels?.[0], box = (label ?? control).getBoundingClientRect();
      if (!box.width || control.closest('[inert], [aria-hidden=true]') && !dot) continue;
      control.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      const at = control.getBoundingClientRect(), x = at.x + at.width / 2, y = at.y + at.height / 2;
      for (const [dx, dy] of dot || label ? [[0, -11.5], [0, 11.5]] : [[-11.5, 0], [11.5, 0], [0, -11.5], [0, 11.5]]) {
        const hit = document.elementFromPoint(x + dx!, y + dy!);
        if (hit && (control.contains(hit) || label?.contains(hit))) continue;
        found.add((control.getAttribute('aria-label') ?? (control.textContent || control.className || control.tagName)).trim().replace(/\d+/g, '#').slice(0, 40) + ' ' + Math.round(at.width) + 'x' + Math.round(at.height));
      }
    }
    return [...found];
  });
  const found: Record<string, string[]> = {};
  const look = async (name: string) => { await page.waitForTimeout(400); const list = await small(); if (list.length) found[name] = list; };
  for (const title of ['Walk', 'Write']) await addHabit(page, title);
  await look('Today');
  await page.locator('nav .nav-item', { hasText: 'Later' }).first().click();
  await look('Later');
  await page.locator('nav .nav-item', { hasText: 'Today' }).first().click();
  await page.locator('#workspace-settings').click();
  await look('Settings');
  await closeDialog(page);
  assert.deepEqual(found, {});
}

/** Window sizes, page changes, finishing a task and failures, with enough tasks to make the pages long. */
export async function exerciseInterface(browser: Browser, directory: string): Promise<void> {
  const store = await openWorkspaceStore(join(directory, 'tracker.db'));
  const today = localDay(new Date());
  for (let i = 1; i <= 24; i++) {
    store.tasks.add({ title: 'Open task ' + i, plannedDate: today });
    store.tasks.add({ title: 'Planned task ' + i, plannedDate: addDays(today, i) });
  }
  const project = store.projects.addProject({ title: 'A film of twenty minutes', description: '' });
  store.books.save(project.id, { lock: true, answers: { ...emptyAnswers, want: 'A film that friends watch to the end', deaths: [{ id: 'late', text: 'I never begin' }],
    path: [{ id: 'cut', title: 'A first cut', steps: [{ id: 'story', title: 'Write the story' }] }] } });
  store.close();
  const server = await startWorkspaceServer({ dataDirectory: directory });
  const context = await browser.newContext({ viewport: FULL });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    await page.goto(server.origin, { waitUntil: 'domcontentloaded' });
    await page.locator('.day-list > li').first().waitFor();
    const failures: string[] = [];
    for (const [name, check] of Object.entries({ sizes: exerciseSizes, 'page top': exercisePageTop, 'page buttons': exercisePageButtons, 'one look': exerciseOneLook, appearance: exerciseAppearance, fonts: exerciseFonts, 'finish a task': exerciseFinish, closing: exerciseClosing, turning: exerciseTurning, loading: exerciseLoading, saving: exerciseSaving, still: exerciseStill, undo: exerciseUndo, days: exerciseDays, 'one control': exerciseOneControl, keyboard: exerciseKeyboard, contrast: exerciseContrast, targets: exerciseTargets, 'failed settings': exerciseFailedSettings, 'no answer': exerciseNoAnswer })) {
      try { await check(page); }
      catch (error) {
        failures.push(name + ': ' + (error instanceof Error ? error.message : String(error)));
        await page.unrouteAll({ behavior: 'ignoreErrors' });
        await page.setViewportSize(FULL);
        await change(page, { size: 'standard', language: 'en', reducedMotion: false });
      }
    }
    assert.deepEqual(failures, []);
  } finally {
    await context.close();
    await server.close();
  }
}
