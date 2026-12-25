// Run by sidebar.test.mjs: drives the real Tempo sidebar in an invisible Electron window.
const path = require('node:path');

const dir = process.env.SLP_SIDEBAR_TEST_DIR;

if (process.type === 'renderer') {
  window.__locked = 0;
  window.desktop = require('./desktopStub.cjs')(dir, {
    lock: {
      status: async () => ({ enabled: true, unlocked: true }),
      lock: async () => void window.__locked++,
    },
  });
} else {
  const assert = require('node:assert/strict');
  const openPage = require('./electronPage.cjs');

  openPage({
    dir,
    width: 1280,
    height: 800,
    preload: __filename,
    // Keep CSS transitions advancing when the Windows desktop is locked or occluded.
    offscreen: true,
    untilTimeout: 8000,
    untilInterval: 30,
  }, async ({ win, wc, js, sleep, until, eq, step }) => {
    const key = async (keyCode, modifiers = []) => {
      wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
      if (keyCode === 'Enter' || keyCode === 'Space') wc.sendInputEvent({ type: 'char', keyCode, modifiers });
      wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
      await sleep(70);
    };
    const moveMouse = async (x, y, modifiers = []) => {
      wc.sendInputEvent({ type: 'mouseMove', x, y, modifiers });
      await sleep(25);
    };

    await wc.loadFile(path.join(dir, 'dist', 'index.html'));
    wc.debugger.attach('1.3');
    await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    wc.focus();
    await until(`document.querySelector('.sidebar.sb-dock') && document.querySelector('.main .page')`);
    await until(`window.innerWidth >= 1200`, 'window is 1280px wide');
    // Park mouse away from the sidebar first
    await moveMouse(600, 300);

    const iconPositions = `[...document.querySelectorAll(
      '.sb-panel :is(.brand-icon, .sb-btn > svg, .sb-foot-btn > svg, .qj-open > svg, .sb-draft-btn > svg, .sb-pip-svg)'
    )].map(icon => {
      const r = icon.getBoundingClientRect();
      const parent = icon.closest('.sb-brand-slot, button, .sb-pip-wrap').getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height / 2, r.left >= parent.left && r.right <= parent.right];
    })`;
    const rail = await js(`return ${iconPositions}`);
    assert.ok(rail.length >= 14 && rail.every(([x, , fits]) => x === 34 && fits), 'all icons centered on the 68px rail');

    step('default compact 68px icon rail with Calendar right after Dashboard');
    await eq(`Math.round(document.querySelector('.sidebar.sb-dock').getBoundingClientRect().width)`, 68);
    await eq(`Math.round(document.querySelector('.sb-panel').getBoundingClientRect().width)`, 68);
    await eq(`document.querySelector('.sidebar.sb-dock').dataset.expanded`, 'false');
    await eq(`document.querySelector('.sidebar.sb-dock').dataset.pinned`, 'false');
    await eq(
      `[...document.querySelectorAll('.sb-sections .sb-btn')].map((b) => b.getAttribute('aria-label'))`,
      ['Dashboard', 'Calendar', 'Caseload', 'Sessions', 'Goals', 'Paperwork', 'Contacts', 'Reports and tools'],
    );
    await eq(`document.querySelector('.qj-open').offsetHeight < 40`, true, 'Quick jump stays single-line');
    await eq(
      `getComputedStyle(document.querySelector('.sb-panel')).backgroundImage.includes('linear-gradient')`,
      true,
      '--wash gradient in collapsed state',
    );
    await eq(
      `getComputedStyle(document.querySelector('.sb-pip-svg .pip-float')).animationName`,
      'none',
      'Pip has no persistent animation in sidebar',
    );

    step('drag suppresses hover expand; normal hover opens overlay without shifting main');
    await eq(`Math.round(document.querySelector('.main').getBoundingClientRect().left)`, 68);
    // Press mouse down inside .main and move into sidebar while button is held -> must NOT expand
    wc.sendInputEvent({ type: 'mouseDown', x: 72, y: 200, button: 'left', clickCount: 1 });
    await sleep(30);
    await moveMouse(30, 200, ['leftButtonDown']);
    await sleep(200);
    await eq(`document.querySelector('.sidebar.sb-dock').dataset.expanded`, 'false', 'drag suppresses hover expansion');
    wc.sendInputEvent({ type: 'mouseUp', x: 72, y: 200, button: 'left', clickCount: 1 });
    await moveMouse(600, 200);
    await sleep(40);

    // Real mouse hover into sidebar opens overlay after intent delay, keeping .main fixed at 68px
    await moveMouse(30, 200);
    await until(`document.querySelector('.sidebar.sb-dock').dataset.expanded === 'true'`, 'hover expands sidebar');
    await sleep(240);
    await eq(`Math.round(document.querySelector('.sb-panel').getBoundingClientRect().width)`, 252);
    await eq(`Math.round(document.querySelector('.main').getBoundingClientRect().left)`, 68, 'overlay does not shift main');
    await eq(
      `getComputedStyle(document.querySelector('.sb-panel')).backgroundImage.includes('linear-gradient')`,
      true,
      '--wash gradient in expanded state',
    );

    await eq(iconPositions, rail, 'hover keeps every icon over its rail position');

    step('separate disclosure expands Paperwork children without leaving Dashboard');
    await js(`document.querySelector('button[aria-label="Expand Paperwork pages"]').click()`);
    await until(`document.querySelector('#sb-sub-paperwork')`);
    await eq(
      `Boolean(document.querySelector('.sidebar [aria-label="Dashboard"][aria-current="page"]'))`,
      true,
      'still on Dashboard',
    );
    await eq(
      `[...document.querySelectorAll('#sb-sub-paperwork button')].map((b) => b.innerText.trim())`,
      ['Meetings', 'Caseload Evals', 'Initial Evals', 'Progress Reports'],
    );

    step('clicking a child navigates and keeps active child visible');
    await js(`[...document.querySelectorAll('#sb-sub-paperwork button')].find((b) => b.innerText.trim() === 'Meetings').click()`);
    await until(`document.querySelector('.page h1')?.innerText.includes('Meetings')`);
    await eq(`document.querySelector('#sb-sub-paperwork .sb-sub-btn.current')?.innerText.trim()`, 'Meetings');

    step('pointer leave collapses unpinned overlay after grace period');
    await moveMouse(600, 300);
    await until(`document.querySelector('.sidebar.sb-dock').dataset.expanded === 'false'`, 'pointer leave collapses overlay');

    step('first Tab into collapsed sidebar keeps focus inside and outside click closes it');
    await js(`document.activeElement?.blur?.()`);
    await key('Tab');
    await until(`document.querySelector('.sidebar.sb-dock').dataset.expanded === 'true'`, 'first Tab expands overlay');
    await eq(`document.querySelector('.sidebar.sb-dock').contains(document.activeElement)`, true, 'focus stays inside sidebar');
    await eq(`document.activeElement.classList.contains('sb-btn')`, true, 'first Tab lands on nav button, not unmounted toggle');
    wc.sendInputEvent({ type: 'mouseDown', x: 700, y: 20, button: 'left', clickCount: 1 });
    await sleep(30);
    wc.sendInputEvent({ type: 'mouseUp', x: 700, y: 20, button: 'left', clickCount: 1 });
    await until(`document.querySelector('.sidebar.sb-dock').dataset.expanded === 'false'`, 'outside pointerdown closes focus-expanded overlay');

    step('keyboard focus expands overlay and Escape closes it restoring focus outside sidebar');
    await js(`document.querySelector('.main button')?.focus()`);
    await js(`
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
      document.querySelector('.sidebar .sb-btn')?.focus();
    `);
    await until(`document.querySelector('.sidebar.sb-dock').dataset.expanded === 'true'`, 'focus expands overlay');
    await key('Escape');
    await until(`document.querySelector('.sidebar.sb-dock').dataset.expanded === 'false'`, 'Escape closes overlay');
    await eq(`document.querySelector('.sidebar.sb-dock').contains(document.activeElement)`, false, 'focus restored outside sidebar');

    step('pinning reserves 252px space and persists across reload');
    await js(`document.querySelector('.sb-brand-toggle').click()`);
    await until(`document.querySelector('.sb-pin-btn')`);
    await js(`document.querySelector('.sb-pin-btn').click()`);
    await until(`document.querySelector('.sidebar.sb-dock').dataset.pinned === 'true'`);
    await sleep(240);
    await eq(`Math.round(document.querySelector('.sidebar.sb-dock').getBoundingClientRect().width)`, 252);
    await eq(`Math.round(document.querySelector('.main').getBoundingClientRect().left)`, 252, 'pinned reserves space');
    await eq(`localStorage.getItem('slp-sidebar-pinned')`, '1');

    // Reload and confirm pin preference persisted
    await wc.reload();
    await until(`document.querySelector('.sidebar.sb-dock') && document.querySelector('.main .page')`);
    await eq(`document.querySelector('.sidebar.sb-dock').dataset.pinned`, 'true', 'pin preference persisted across reload');

    step('1000x640 forces pinned sidebar into temporary overlay without cramping main');
    win.setContentSize(1000, 640);
    await until(`window.innerWidth <= 1000 && document.querySelector('.sidebar.sb-dock').dataset.pinned === 'false'`, 'narrow viewport switches to overlay mode');
    await sleep(240);
    await eq(`Math.round(document.querySelector('.sidebar.sb-dock').getBoundingClientRect().width)`, 68, 'dock stays 68px at 1000x640');
    await eq(`Math.round(document.querySelector('.main').getBoundingClientRect().left)`, 68);
    await eq(
      `document.querySelector('.sb-pip-foot').getBoundingClientRect().bottom <= 640`,
      true,
      'footer and Pip fit inside 640px height',
    );
    await eq(`Boolean(document.querySelector('.sidebar [aria-label="Settings"]'))`, true);
    await eq(`Boolean(document.querySelector('.sidebar [aria-label="Report a bug"]'))`, true);
    await eq(`Boolean(document.querySelector('.sidebar [aria-label="Feedback"]'))`, true);
    await eq(`Boolean(document.querySelector('.sidebar [aria-label="Lock now"]'))`, true);

    step('revealing the short rail with an active submenu leaves targets stationary');
    const shortRail = await js(`return ${iconPositions}`);
    await js(`document.querySelector('.sb-brand-toggle').click()`);
    await until(`document.querySelector('.sidebar.is-expanded')`);
    // Sample the first frame deterministically, before row widths have grown to fit disclosures.
    await js(`document.querySelector('.sb-panel').getAnimations({ subtree: true })
      .filter(a => a.transitionProperty === 'width').forEach(a => { a.currentTime = 0; a.pause(); })`);
    await eq(iconPositions, shortRail, 'icons stay visible when the chevrons mount');
    await js(`document.querySelector('.sb-panel').getAnimations({ subtree: true })
      .filter(a => a.transitionProperty === 'width').forEach(a => a.finish())`);
    await eq(iconPositions, shortRail, 'short window keeps row heights and active page position');
    await key('Escape');
    await until(`!document.querySelector('.sidebar.is-expanded')`);

    step('dark mode preserves --wash gradient and resizing back restores pinned state');
    await js(`document.documentElement.classList.add('dark'); document.querySelector('.app').dataset.theme = 'dark'`);
    await eq(
      `getComputedStyle(document.querySelector('.sb-panel')).backgroundImage.includes('linear-gradient')`,
      true,
      'dark mode --wash gradient',
    );
    win.setContentSize(1280, 800);
    await until(`window.innerWidth >= 1200 && document.querySelector('.sidebar.sb-dock').dataset.pinned === 'true'`);

    step('Sessions subtree and Settings/Customize disclosure preserve routes and PageTabs');
    await js(`document.querySelector('.sidebar [aria-label="Sessions"]').click()`);
    await until(`document.querySelector('#sb-sub-sessions')`);
    await eq(
      `[...document.querySelectorAll('#sb-sub-sessions button')].map((b) => b.innerText.trim())`,
      ['Today', 'History', 'Tracker', 'Billing'],
    );
    await eq(
      `[...document.querySelectorAll('.page-tabs button')].map((b) => b.innerText.trim())`,
      ['Sessions', 'Session Tracker', 'Billing Log'],
    );
    await js(`document.querySelector('button[aria-label="Expand Settings pages"]').click()`);
    await until(`document.querySelector('#sb-sub-settings')`);
    await js(`[...document.querySelectorAll('#sb-sub-settings button')].find((b) => b.innerText.trim() === 'Customize').click()`);
    await until(`document.querySelector('.page h1')?.innerText.includes('Customize')`);
    await eq(
      `[...document.querySelectorAll('.page-tabs button')].map((b) => b.innerText.trim())`,
      ['Settings', 'Customize'],
    );

    step('unpinning and opening a modal suppresses sidebar hover expansion');
    await js(`document.querySelector('.sb-pin-btn').click()`);
    await until(`document.querySelector('.sidebar.sb-dock').dataset.expanded === 'false'`);
    await js(`document.querySelector('.qj-open').click()`);
    await until(`document.querySelector('dialog[open]')`);
    await moveMouse(30, 200);
    await sleep(180);
    await eq(`document.querySelector('.sidebar.sb-dock').dataset.expanded`, 'false', 'modal suppresses hover expand');
    await key('Escape');
    await until(`!document.querySelector('dialog[open]')`);
  });
}
