import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';

import {
  APP_PACKAGE,
  adb,
  captureDevicePresentation,
  clearIsolatedApp,
  collapseSystemPanels,
  createVersionTwoDatabase,
  grantRunPermissions,
  installVersionTwoDatabase,
  pushFixture,
  readFrameMetrics,
  resetFrameMetrics,
  restoreDevicePresentation,
  setDevicePresentation,
} from '../support/android.mjs';
import { parseGfxInfo } from '../support/performance.mjs';
import { verifyAdaptiveEdgeHold, verifySmallHoldDrift } from '../support/routineGestures.mjs';
import { openAndroidSession } from '../support/session.mjs';
import {
  beginCardDrag,
  byId,
  byLabel,
  byText,
  capture,
  collectRoutineTitles,
  dragCardToEdge,
  elementRect,
  scrollToLabel,
  scrollToTextContaining,
  scrollToTop,
  scrollBeforeHoldActivation,
  scrollViewport,
  holdAndDragFromTo,
  swipeAcross,
  swipeHintAway,
  tapElementAt,
  tapLabel,
  tapOkUntilClosed,
  tapText,
  visibleRoutineTitles,
  waitForDisplayed,
  waitForSettled,
} from '../support/ui.mjs';

const e2eRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = resolve(e2eRoot, 'fixtures/17-routines.json');
const timedFixturePath = resolve(e2eRoot, 'fixtures/timed-routine.json');
const repsFixturePath = resolve(e2eRoot, 'fixtures/reps-routine.json');
const repsTitle = 'E2E Reps Routine';
const fixture = JSON.parse(await readFile(fixturePath, 'utf8'));
const expectedTitles = fixture.checklists.map(({ title }) => title);
const firstTitle = expectedTitles[0];
const secondTitle = expectedTitles[1];
const lastTitle = expectedTitles.at(-1);
const temporaryTitle = 'E2E Temporary Routine';
const runId = randomUUID();
const createdDocuments = new Set();

let driver;
let presentation;
let presentationChanged = false;

async function isDisplayed(element) {
  try {
    return await element.isDisplayed();
  } catch {
    return false;
  }
}

async function activateLibrary() {
  collapseSystemPanels();
  await driver.activateApp(APP_PACKAGE);
  await waitForDisplayed(byId(driver, 'library-safe-area'), 30_000);
}

async function expectTopTitle(title) {
  await scrollToTop(driver);
  await driver.waitUntil(
    async () => (await visibleRoutineTitles(driver))[0] === title,
    {
      timeout: 15_000,
      interval: 250,
      timeoutMsg: `Expected ${title} to be the first visible routine`,
    },
  );
}

async function openSettings() {
  await tapLabel(driver, 'Settings');
  await waitForDisplayed(byId(driver, 'settings-safe-area'));
}

async function returnFromSettings() {
  await tapLabel(driver, 'Back to my routines');
  await waitForDisplayed(byId(driver, 'library-safe-area'));
}

async function selectBackupFromDownloads(fileName) {
  const downloads = driver.$(
    'android=new UiSelector().resourceId("android:id/title").text("Downloads")',
  );
  const filesInDownloads = byText(driver, 'Files in Downloads');
  const roots = byLabel(driver, 'Show roots');
  const downloadsVisible = async () => await isDisplayed(filesInDownloads) || await isDisplayed(downloads);

  await driver.updateSettings({ waitForIdleTimeout: 500 });
  try {
    const importButton = await scrollToLabel(driver, 'Import backup');
    await waitForSettled(driver, importButton);
    await tapElementAt(driver, importButton);

    // Android can restore the Downloads list directly or open its root picker.
    await driver.waitUntil(
      async () => await downloadsVisible() || await isDisplayed(roots),
      { timeout: 15_000, timeoutMsg: 'Android file picker did not open after tapping Import backup.' },
    );
    if (!await downloadsVisible()) {
      await roots.click();
      await driver.waitUntil(downloadsVisible, { timeout: 15_000, timeoutMsg: 'Android file picker did not show Downloads.' });
    }
    if (await isDisplayed(downloads)) {
      await downloads.click();
      // Wait for the drawer to close before tapping a file.
      await downloads.waitForDisplayed({ reverse: true });
    }
    await waitForDisplayed(filesInDownloads);
    const file = await scrollToTextContaining(driver, fileName);
    await file.click();
  } finally {
    await driver.updateSettings({ waitForIdleTimeout: 0 });
  }
}

async function finishAndroidSaveDialog(fileName) {
  const filenameInput = await waitForDisplayed(
    driver.$('android=new UiSelector().className("android.widget.EditText")'),
  );
  await filenameInput.setValue(fileName);
  const candidates = [
    driver.$('id=com.google.android.documentsui:id/action_menu_save'),
    byText(driver, 'Save'),
    byText(driver, 'SAVE'),
  ];
  let saveButton;
  await driver.waitUntil(
    async () => {
      for (const candidate of candidates) {
        if (await isDisplayed(candidate)) {
          saveButton = candidate;
          return true;
        }
      }
      return false;
    },
    {
      timeout: 20_000,
      interval: 250,
      timeoutMsg: 'Android save dialog did not expose its Save action.',
    },
  );
  // The underlying Settings tree can be visible before the document activity's
  // closing transition is ready to accept touches. Use platform idle detection
  // here, as for the import picker, without slowing the gesture scenarios.
  await driver.updateSettings({ waitForIdleTimeout: 500 });
  try {
    await saveButton.click();
    await filenameInput.waitForDisplayed({ reverse: true, timeout: 20_000 });
    await waitForDisplayed(byId(driver, 'settings-safe-area'));
  } finally {
    await driver.updateSettings({ waitForIdleTimeout: 0 });
  }
}

async function openEditor(title) {
  const card = await scrollToLabel(driver, `Edit ${title}`);
  await card.click();
  await waitForDisplayed(byId(driver, 'editor-safe-area'));
}

async function tapAfterRotation(orientation, locate) {
  // The destination can appear in the accessibility tree before it accepts touches.
  await driver.updateSettings({ waitForIdleTimeout: 500 });
  try {
    await driver.waitUntil(async () => {
      if (await driver.getOrientation() !== orientation) return false;
      const { width, height } = await driver.getWindowRect();
      return orientation === 'PORTRAIT' ? height > width : width > height;
    }, { timeout: 5_000, timeoutMsg: `Display did not settle in ${orientation}` });
    const target = await locate();
    await (await waitForSettled(driver, target)).click();
  } finally {
    await driver.updateSettings({ waitForIdleTimeout: 0 });
  }
}

async function selectLabeledOption(label) {
  await tapLabel(driver, label);
  await driver.waitUntil(
    async () => {
      try {
        return await byLabel(driver, label).getAttribute('selected') === 'true';
      } catch {
        return false;
      }
    },
    {
      timeout: 15_000,
      interval: 150,
      timeoutMsg: `${label} did not become selected`,
    },
  );
}

async function returnFromRunWithBackConfirmation() {
  await driver.back();
  await waitForDisplayed(byText(driver, 'Stop run?'));
  const cancelButton = await waitForDisplayed(
    driver.$('id=android:id/button2'),
  );
  await cancelButton.click();
  await waitForDisplayed(byId(driver, 'run-header'));

  await driver.back();
  await waitForDisplayed(byText(driver, 'Stop run?'));
  const stopButton = await waitForDisplayed(
    driver.$('id=android:id/button1'),
  );
  await stopButton.click();
  await waitForDisplayed(byId(driver, 'library-safe-area'));
}

async function editLastStep() {
  await expectTopTitle(firstTitle);
  await openEditor(firstTitle);
  const lastStep = await scrollToLabel(driver, `Edit step 11: ${fixture.checklists[0].items[10].text}`);
  await lastStep.click();
  const lastStepInput = await waitForDisplayed(byId(driver, 'step-text-10'));
  await lastStepInput.setValue('Make coffee and place the mug beside breakfast');
  assert.equal(await driver.isKeyboardShown(), true);
  const [inputRect, windowRect] = await Promise.all([
    elementRect(driver, lastStepInput),
    driver.getWindowRect(),
  ]);
  assert.ok(
    inputRect.y + inputRect.height <= windowRect.height,
    'focused editor row should remain above the resized keyboard viewport',
  );
  // A timer from the open step's chips, and one from the panel. The switch's
  // Timer half shows the times under the open step, and the list scrolls
  // them above the keyboard; tap them once they've stopped moving.
  await (await waitForDisplayed(byId(driver, 'step-switch-10-timer'))).click();
  const thirtySeconds = await waitForDisplayed(byId(driver, 'step-chip-10-30'));
  await (await waitForSettled(driver, thirtySeconds)).click();
  // The step stays open; tapping the step above moves to it, and its own
  // Timer half shows its times and ⋯.
  await (await scrollToLabel(driver, `Edit step 10: ${fixture.checklists[0].items[9].text}`)).click();
  await (await waitForDisplayed(byId(driver, 'step-switch-9-timer'))).click();
  const more = await waitForDisplayed(byId(driver, 'step-more-9'));
  await (await waitForSettled(driver, more)).click();
  await waitForDisplayed(byId(driver, 'timer-panel'));
  await byId(driver, 'timer-plus').click();
  await byId(driver, 'timer-done').click();
  // Done returns to typing in the step. The Save bar sits under the keyboard;
  // with the keyboard put away, Save closes the step and saves.
  await waitForDisplayed(byId(driver, 'step-text-9'));
  await driver.hideKeyboard();
  await byId(driver, 'save').click();
  await waitForDisplayed(byId(driver, 'library-safe-area'));
  await expectTopTitle(firstTitle);
}

/** Exports a backup from Settings (open) and returns it, parsed; the file is kept as an artifact. */
async function exportBackup(label) {
  const exportName = `voice-checklist-e2e-${label}-${runId}.json`;
  const exportPath = `/sdcard/Download/${exportName}`;
  createdDocuments.add(exportPath);
  const exportButton = await scrollToLabel(driver, 'Export backup');
  await (await waitForSettled(driver, exportButton)).click();
  await finishAndroidSaveDialog(exportName);
  await waitForDisplayed(byId(driver, 'settings-safe-area'), 30_000);
  const exportedFiles = adb(['shell', 'find', '/sdcard/Download', '-maxdepth', '1', '-name', exportName], { capture: true }).trim();
  assert.notEqual(exportedFiles, '', 'Android export should write a backup file');
  const exportedText = adb(['shell', 'cat', exportPath], { capture: true });
  await writeFile(resolve(process.env.E2E_ARTIFACT_DIR, `${label}-backup.json`), exportedText);
  return JSON.parse(exportedText);
}

/** Taps text where it's drawn, such as a number on a reps dial (a number is tapped to pick it). */
async function tapShownText(text) {
  const matches = await driver.$$(`android=new UiSelector().text("${text}")`);
  for (const element of matches) {
    if (await element.isDisplayed()) {
      await element.click();
      return;
    }
  }
  throw new Error(`nothing showing "${text}"`);
}

/** Holds the run's ✕ until the run stops (it takes 1.2 s). */
async function holdToStopRun() {
  const stop = await waitForDisplayed(byId(driver, 'stop-hold-control'));
  const { x, y, width, height } = await elementRect(driver, stop);
  const center = `${Math.round(x + width / 2)} ${Math.round(y + height / 2)}`;
  // With Edit clicked 2.1 s after portrait on Pixel 11 Pro, native Stop holds
  // opened the editor in both trials. The W3C hold opened it in one of two.
  adb(['shell', `input touchscreen motionevent DOWN ${center} && sleep 1.24 && input touchscreen motionevent UP ${center}`], { capture: true });
}

/** A step's badge as TalkBack reads it, in the open editor. */
async function badgeLabel(index) {
  return (await waitForDisplayed(byId(driver, `step-clock-${index}`))).getAttribute('content-desc');
}

before(async () => {
  driver = await openAndroidSession();
  presentation = captureDevicePresentation();
});

async function cleanupScenario() {
  const errors = [];
  const attempt = async (action) => {
    try { await action(); } catch (error) { errors.push(error); }
  };
  // Cancel both native input events and Appium pointer sources. Attempt every
  // cleanup even if one fails, so a failed gesture cannot strand later groups.
  await attempt(() => adb(['shell', 'input', 'touchscreen', 'motionevent', 'CANCEL', '0', '0'], { capture: true }));
  await attempt(() => driver.releaseActions());
  await attempt(() => adb(['shell', 'am', 'force-stop', APP_PACKAGE]));
  if (presentationChanged && presentation) {
    await attempt(() => {
      restoreDevicePresentation(presentation);
      presentationChanged = false;
    });
  }
  for (const remotePath of createdDocuments) {
    await attempt(() => {
      adb(['shell', 'rm', '-f', remotePath]);
      createdDocuments.delete(remotePath);
    });
  }
  if (errors.length) throw new AggregateError(errors, 'Scenario cleanup failed');
}

after(async () => {
  if (driver) {
    try {
      await cleanupScenario();
    } finally {
      await driver.deleteSession();
    }
  }
});

function scenario(name, { artifactId = name.split(':')[0], ...options }, run) {
  test(name, { concurrency: false, ...options }, async (context) => {
    context.after(async () => {
      try {
        await capture(driver, `${artifactId}-final-state`);
      } catch {
        // A disconnected device must not prevent cleanup attempts.
      }
      await cleanupScenario();
    });
    // Retry any unfinished cleanup before resetting this group's isolated app.
    await cleanupScenario();
    await run();
  });
}

async function importFreshLibrary({ path = fixturePath, titles = expectedTitles } = {}) {
  clearIsolatedApp();
  const backupName = `voice-checklist-e2e-import-${runId}-${randomUUID()}.json`;
  createdDocuments.add(`/sdcard/Download/${backupName}`);
  pushFixture(path, backupName);
  collapseSystemPanels();
  await driver.activateApp(APP_PACKAGE);
  await tapText(driver, 'Use on this device');
  await waitForDisplayed(byId(driver, 'library-empty-state'));
  await openSettings();
  await selectBackupFromDownloads(backupName);
  await waitForDisplayed(byText(driver, 'Import complete'), 30_000);
  await tapOkUntilClosed(driver, 'Import complete');
  await returnFromSettings();
  assert.deepEqual(await collectRoutineTitles(driver), titles);
  await expectTopTitle(titles[0]);
}

scenario(
  'migration: preserves the real version-two library order',
  { timeout: 120_000 },
  async () => {
    const databasePath = resolve(
      process.env.E2E_ARTIFACT_DIR,
      'version-two-library.db',
    );
    createVersionTwoDatabase(databasePath);
    installVersionTwoDatabase(databasePath);

    await activateLibrary();
    assert.deepEqual(
      await visibleRoutineTitles(driver),
      ['Legacy Alpha', 'Legacy Zulu', 'Legacy Older'],
    );
    await capture(driver, '01-version-two-migration');

    await driver.terminateApp(APP_PACKAGE);
  },
);

scenario(
  'layout-scroll: imports routines and verifies layout, hold arbitration, and ordinary scrolling',
  { timeout: 8 * 60_000 },
  async () => {
    await importFreshLibrary();

    const firstCard = byLabel(driver, `Edit ${firstTitle}`);
    const secondCard = byLabel(driver, `Edit ${secondTitle}`);
    const [firstRect, secondRect] = await Promise.all([
      elementRect(driver, firstCard),
      elementRect(driver, secondCard),
    ]);
    assert.equal(firstRect.y, secondRect.y, 'phone layout should have two columns');
    assert.equal(firstRect.height, secondRect.height, 'cards should have fixed heights');
    assert.notEqual(firstRect.x, secondRect.x, 'cards should occupy distinct columns');
    assert.match(
      await driver.getPageSource(),
      new RegExp(fixture.checklists[0].items[1].text),
      'the accessibility tree should retain the full clipped step list',
    );

    const [titleRect, newRect, settingsRect] = await Promise.all([
      elementRect(driver, byText(driver, 'Routines')),
      elementRect(driver, byLabel(driver, 'New routine')),
      elementRect(driver, byLabel(driver, 'Settings')),
    ]);
    const centersY = [titleRect, newRect, settingsRect].map(
      ({ y, height }) => y + height / 2,
    );
    assert.ok(
      Math.max(...centersY) - Math.min(...centersY) <= 2,
      'the title, New, and Settings controls should share one header row',
    );
    assert.ok(
      titleRect.x < newRect.x && newRect.x < settingsRect.x,
      'the header should arrange the title, New, and Settings from left to right',
    );

    const firstYBeforeScroll = (await elementRect(driver, firstCard)).y;
    await scrollBeforeHoldActivation(driver, firstCard);
    assert.ok(
      (await elementRect(driver, firstCard)).y < firstYBeforeScroll - 20,
      'moving before hold activation should scroll instead of beginning a drag',
    );
    assert.equal(await isDisplayed(byId(driver, 'editor-safe-area')), false);

    await expectTopTitle(firstTitle);
    await verifySmallHoldDrift(driver, byLabel(driver, `Edit ${firstTitle}`));
    console.info('Small thumb drift activated drag');
    const beforeFeedbackScroll = (await elementRect(driver, firstCard)).y;
    await scrollBeforeHoldActivation(driver, byLabel(driver, `Edit ${firstTitle}`), { holdMs: 260 });
    assert.ok((await elementRect(driver, firstCard)).y < beforeFeedbackScroll - 20,
      'moving after hold feedback starts should still scroll before activation');
    assert.equal(await isDisplayed(byId(driver, 'editor-safe-area')), false);
    assert.equal(await isDisplayed(byId(driver, 'routine-drop-slot')), false);
    await expectTopTitle(firstTitle);
    await verifyAdaptiveEdgeHold(driver, 'bottom');
    console.info('Adaptive bottom-edge hold, outward scroll, and retreat passed');
    assert.deepEqual(await collectRoutineTitles(driver), expectedTitles,
      'native touch cancellation should restore the original routine order');
    await expectTopTitle(firstTitle);

    resetFrameMetrics();
    for (let swipe = 0; swipe < 3; swipe += 1) {
      await scrollViewport(driver, 'down', 0.65);
      await scrollViewport(driver, 'up', 0.65);
    }
    const scrollFrames = readFrameMetrics();
    assert.ok(parseGfxInfo(scrollFrames).totalFrames > 0);
    await writeFile(resolve(process.env.E2E_ARTIFACT_DIR, 'scroll-gfxinfo.txt'), scrollFrames);
    await writeFile(resolve(process.env.E2E_ARTIFACT_DIR, 'scroll-frame-summary.json'),
      JSON.stringify(parseGfxInfo(scrollFrames), null, 2));

    await scrollToLabel(driver, `Edit ${lastTitle}`);
    assert.equal(await byLabel(driver, 'New routine').isDisplayed(), true);
    assert.equal(await byLabel(driver, 'Settings').isDisplayed(), true);
    await capture(driver, '02-library-seventeen-routines');
  },
);

scenario('lesson: closes with Back and persists hint dismissal', { timeout: 4 * 60_000 }, async () => {
  await importFreshLibrary();

  await scrollToTop(driver);
  const arrangeHint = await waitForDisplayed(
    byLabel(driver, 'Learn how to move routines'),
  );
  await tapElementAt(driver, arrangeHint, { yRatio: 0.2 });
  await waitForDisplayed(
    byLabel(driver, 'Demonstrating how to move a routine'),
  );
  await capture(driver, '03-full-screen-arrange-lesson');
  await byLabel(driver, 'Demonstrating how to move a routine')
    .waitForDisplayed({ reverse: true, timeout: 10_000 });
  await waitForDisplayed(byLabel(driver, 'Learn how to move routines'));

  // Capture can outlast the short lesson. Check Back on a fresh showing.
  await tapElementAt(driver, arrangeHint, { yRatio: 0.2 });
  await waitForDisplayed(byLabel(driver, 'Demonstrating how to move a routine'));
  await driver.back();
  await waitForDisplayed(byLabel(driver, 'Learn how to move routines'));

  await swipeHintAway(driver);
  await driver.terminateApp(APP_PACKAGE);
  await activateLibrary();
  assert.equal(
    await isDisplayed(byLabel(driver, 'Learn how to move routines')),
    false,
    'dismissed teaching hint should remain dismissed after relaunch',
  );
});

scenario('reorder: persists offscreen drops and cancels interruption', { timeout: 6 * 60_000 }, async () => {
  await importFreshLibrary();
  await swipeHintAway(driver);
  resetFrameMetrics();
  await expectTopTitle(firstTitle);
  await dragCardToEdge(driver, byLabel(driver, `Edit ${firstTitle}`), 'down');
  await expectTopTitle(secondTitle);
  assert.deepEqual(await collectRoutineTitles(driver), [...expectedTitles.slice(1), firstTitle]);
  await capture(driver, '04-first-routine-moved-last');

  await driver.terminateApp(APP_PACKAGE);
  await activateLibrary();
  await expectTopTitle(secondTitle);
  assert.deepEqual(await collectRoutineTitles(driver), [...expectedTitles.slice(1), firstTitle]);

  const movedFirstCard = await scrollToLabel(driver, `Edit ${firstTitle}`);
  await dragCardToEdge(driver, movedFirstCard, 'up');
  await expectTopTitle(firstTitle);
  assert.deepEqual(await collectRoutineTitles(driver), expectedTitles);
  await capture(driver, '05-last-routine-restored-first');
  console.info('Offscreen reorder and relaunch persistence passed');

  const frameOutput = readFrameMetrics();
  const frameMetrics = parseGfxInfo(frameOutput);
  assert.ok(frameMetrics.totalFrames > 0);
  await writeFile(
    resolve(process.env.E2E_ARTIFACT_DIR, 'reorder-gfxinfo.txt'),
    frameOutput,
  );
  await writeFile(
    resolve(process.env.E2E_ARTIFACT_DIR, 'reorder-frame-summary.json'),
    `${JSON.stringify(frameMetrics, null, 2)}\n`,
  );

  await expectTopTitle(firstTitle);
  const stableOrder = await collectRoutineTitles(driver);
  await expectTopTitle(firstTitle);
  const interruptCard = byLabel(driver, `Edit ${secondTitle}`);
  const interruptRect = await elementRect(driver, interruptCard);
  await beginCardDrag(driver, interruptCard, {
    x: Math.round(interruptRect.x + interruptRect.width / 2),
    y: Math.round(interruptRect.y + interruptRect.height * 1.7),
  });
  await driver.background(2);
  try {
    await driver.releaseActions();
  } catch {
    // App backgrounding may already dispose the active pointer source.
  }
  await waitForDisplayed(byId(driver, 'library-safe-area'));
  assert.deepEqual(await collectRoutineTitles(driver), stableOrder);
});

scenario('run: stops with confirmation and completes all steps', { timeout: 5 * 60_000 }, async () => {
  await importFreshLibrary();
  grantRunPermissions();
  await tapLabel(driver, `Start ${firstTitle}`);
  await waitForDisplayed(byId(driver, 'run-header'), 45_000);
  await byId(driver, 'manual-next').click();
  await returnFromRunWithBackConfirmation();
  await expectTopTitle(firstTitle);

  await tapLabel(driver, `Start ${firstTitle}`);
  await waitForDisplayed(byId(driver, 'run-header'), 45_000);
  for (let index = 0; index < fixture.checklists[0].items.length; index += 1) {
    await byId(driver, 'manual-next').click();
    await driver.pause(180);
  }
  await waitForDisplayed(byId(driver, 'completion-screen'), 30_000);
  await capture(driver, '06-run-completion');
  // Next went past Stretch's count without a ✓: "Back to Routines" waits for it.
  const counted = fixture.checklists[0].items.findIndex(({ reps }) => reps != null);
  assert.equal(await byId(driver, 'completion-return').isEnabled(), false);
  await byId(driver, `completion-confirm-${counted}`).click();
  await waitForDisplayed(byId(driver, `completion-confirmed-${counted}`));
  await byId(driver, 'completion-return').click();
  await waitForDisplayed(byId(driver, 'library-safe-area'));
  await expectTopTitle(firstTitle);
});

scenario('editor-reps: a step gets reps from its switch, shown on its badge and kept in a backup', { timeout: 5 * 60_000 }, async () => {
  await importFreshLibrary({ path: repsFixturePath, titles: [repsTitle] });
  await openEditor(repsTitle);
  await (await scrollToLabel(driver, 'Edit step 1: Jumping jacks')).click();
  await (await waitForDisplayed(byId(driver, 'step-switch-0-reps'))).click();
  const twenty = await waitForDisplayed(byId(driver, 'step-reps-chip-0-20'));
  await (await waitForSettled(driver, twenty)).click();
  if (await driver.isKeyboardShown()) await driver.hideKeyboard();
  await byId(driver, 'save').click();
  await waitForDisplayed(byId(driver, 'library-safe-area'));

  // The closed step's badge: the clock and the tally.
  await openEditor(repsTitle);
  assert.equal(await badgeLabel(0), 'Timer and reps for step 1: 30 seconds, 20 reps');
  await capture(driver, '10-editor-reps-badge');
  await driver.back();
  await waitForDisplayed(byId(driver, 'library-safe-area'));

  await openSettings();
  const exported = await exportBackup('editor-reps');
  assert.deepEqual(exported.checklists[0].items, [
    { text: 'Jumping jacks', timer: 30, reps: 20 },
    { text: 'Squats', reps: 15 },
    { text: 'Stretch' },
  ]);
  await returnFromSettings();
});

scenario('counted-run: a finished run\'s confirmed reps become the step\'s target', { timeout: 5 * 60_000 }, async () => {
  await importFreshLibrary({ path: repsFixturePath, titles: [repsTitle] });
  grantRunPermissions();
  await tapLabel(driver, `Start ${repsTitle}`);
  await waitForDisplayed(byId(driver, 'run-header'), 45_000);
  assert.equal(await driver.getOrientation(), 'LANDSCAPE');
  await byId(driver, 'manual-next').click();
  await waitForDisplayed(byId(driver, 'run-reps-dial-1'));
  // Two numbers right of the target is still in the dial (three out is faded away over the ✓).
  await tapShownText('17');
  await byId(driver, 'run-reps-confirm-1').click();
  await waitForDisplayed(byId(driver, 'run-reps-confirmed-1'));
  await capture(driver, '11-counted-run-confirmed');
  await byId(driver, 'manual-next').click();
  await byId(driver, 'manual-next').click();
  await waitForDisplayed(byId(driver, 'completion-screen'), 30_000);
  await byId(driver, 'completion-return').click();
  await waitForDisplayed(byId(driver, 'library-safe-area'));

  // Pixel 7 native Edit taps passed 15/15 at target delays of 0.15–2 s after Library appeared.
  await tapAfterRotation('PORTRAIT', () => scrollToLabel(driver, `Edit ${repsTitle}`));
  await waitForDisplayed(byId(driver, 'editor-safe-area'));
  assert.equal(await badgeLabel(1), 'Reps for step 2: 17 reps');
  await driver.back();
  await waitForDisplayed(byId(driver, 'library-safe-area'));
});

scenario('stopped-run: a run stopped part way leaves the targets as they were', { timeout: 5 * 60_000 }, async () => {
  await importFreshLibrary({ path: repsFixturePath, titles: [repsTitle] });
  grantRunPermissions();
  await tapLabel(driver, `Start ${repsTitle}`);
  await waitForDisplayed(byId(driver, 'run-header'), 45_000);
  await byId(driver, 'manual-next').click();
  await waitForDisplayed(byId(driver, 'run-reps-dial-1'));
  await tapShownText('17');
  await byId(driver, 'run-reps-confirm-1').click();
  await waitForDisplayed(byId(driver, 'run-reps-confirmed-1'));
  await holdToStopRun();
  await waitForDisplayed(byId(driver, 'library-safe-area'), 30_000);

  await tapAfterRotation('PORTRAIT', () => scrollToLabel(driver, `Edit ${repsTitle}`));
  await waitForDisplayed(byId(driver, 'editor-safe-area'));
  assert.equal(await badgeLabel(1), 'Reps for step 2: 15 reps');
  await driver.back();
  await waitForDisplayed(byId(driver, 'library-safe-area'));
});

scenario('create-delete: prepends a routine and deletes it from its editor', { timeout: 4 * 60_000 }, async () => {
  await importFreshLibrary();
  await tapLabel(driver, 'New routine');
  await waitForDisplayed(byId(driver, 'editor-safe-area'));
  await waitForDisplayed(byText(driver, 'Tap + to add your first step'));
  await byId(driver, 'title-input').setValue(temporaryTitle);
  await byId(driver, 'add-step').click();
  await waitForDisplayed(byId(driver, 'step-text-0'));
  await byId(driver, 'step-text-0').setValue('Temporary step');
  await driver.hideKeyboard();
  await byId(driver, 'save').click();
  await waitForDisplayed(byId(driver, 'library-safe-area'));
  await expectTopTitle(temporaryTitle);

  await openEditor(temporaryTitle);
  await byId(driver, 'editor-delete').click();
  await waitForDisplayed(byText(driver, 'Delete this routine?'));
  await byId(driver, 'delete-confirm').click();
  await waitForDisplayed(byId(driver, 'library-safe-area'));
  await waitForDisplayed(byText(driver, `“${temporaryTitle}” deleted`));
  await tapLabel(driver, 'Undo');
  await expectTopTitle(temporaryTitle);

  await openEditor(temporaryTitle);
  await byId(driver, 'editor-delete').click();
  await byId(driver, 'delete-confirm').click();
  await waitForDisplayed(byId(driver, 'library-safe-area'));
  await expectTopTitle(firstTitle);
  assert.equal(await isDisplayed(byLabel(driver, `Edit ${temporaryTitle}`)), false);
});

scenario('editor-settings-backup: preserves a keyboard edit through settings and export', { timeout: 6 * 60_000 }, async () => {
  await importFreshLibrary();
  await editLastStep();
  await openSettings();
  await selectLabeledOption('Dark. Deep forest');
  await returnFromSettings();
  await expectTopTitle(firstTitle);
  await capture(driver, '07-dark-theme-library');

  await openSettings();
  await selectLabeledOption('Light. Warm and bright');
  await returnFromSettings();
  await expectTopTitle(firstTitle);
  await capture(driver, '08-light-theme-library');

  await openSettings();
  await selectLabeledOption('System. Match this device');
  for (const sound of [
    'Wooden Tap. Soft and tactile',
    'Bright Ping. Clear and upbeat',
    'Quiet. No sounds',
    'Soft Chime. Warm and gentle',
  ]) {
    await selectLabeledOption(sound);
  }

  const localAccount = await scrollToLabel(
    driver,
    'This device. Local routine library. Selected',
  );
  assert.equal(await localAccount.isDisplayed(), true);

  const exported = await exportBackup('export');
  assert.deepEqual(Object.keys(exported).sort(), ['checklists', 'exportedAt', 'format', 'version']);
  assert.equal(exported.format, 'voice-driven-checklist-backup');
  assert.equal(exported.version, 1);
  assert.equal(Number.isNaN(Date.parse(exported.exportedAt)), false);
  const expectedBackup = structuredClone(fixture.checklists);
  expectedBackup[0].items[10] = { text: 'Make coffee and place the mug beside breakfast', timer: 30 };
  expectedBackup[0].items[9] = { ...expectedBackup[0].items[9], timer: 60 };
  assert.deepEqual(exported.checklists, expectedBackup,
    'backup must retain routine/step order and edits, with checklist-only data');
  await returnFromSettings();
});

scenario('timers: a timed routine with Listening Off advances while the app is in front', { artifactId: 'timers-foreground', timeout: 4 * 60_000 }, async () => {
  await importFreshLibrary({ path: timedFixturePath, titles: ['E2E Timed Routine'] });
  await tapLabel(driver, 'Start E2E Timed Routine');
  await waitForDisplayed(byId(driver, 'run-header'), 45_000);
  await waitForDisplayed(byId(driver, 'completion-screen'), 45_000);
  await byId(driver, 'completion-return').click();
  await waitForDisplayed(byId(driver, 'library-safe-area'));
});

scenario('timers: a timed routine with Listening On advances while the app is in the background', { artifactId: 'timers-background', timeout: 4 * 60_000 }, async () => {
  await importFreshLibrary({ path: timedFixturePath, titles: ['E2E Timed Routine'] });
  grantRunPermissions();
  await openSettings();
  await selectLabeledOption('On. Say "next", "previous", "repeat"');
  await returnFromSettings();
  await tapLabel(driver, 'Start E2E Timed Routine');
  const firstStep = byId(driver, 'run-step-0');
  await waitForDisplayed(firstStep, 45_000);
  const shell = (args) => adb(args, { capture: true, timeout: 5_000 });
  const service = () => shell(['shell', 'dumpsys', 'activity', 'services', APP_PACKAGE])
    .split('\n').find((line) => line.includes('isForeground=true') && line.includes('channel=voice-checklist-listening'))?.trim();
  await driver.waitUntil(() => Boolean(service()), { timeout: 5_000, timeoutMsg: 'Listening service did not start on the first timed step' });
  await capture(driver, 'timers-background-first-step');
  assert.ok(await firstStep.isDisplayed(), 'The first timer must still be active before going Home');
  const pid = shell(['shell', 'pidof', APP_PACKAGE]).trim().split(/\s+/)[0];
  assert.match(pid, /^\d+$/);
  const activeService = service();
  assert.ok(activeService, 'Listening service must be active when leaving the first timed step');
  const completionLogs = () => shell(['logcat', '-d', '--pid', pid, '-s', 'ReactNativeJS:I'])
    .split('\n').filter((line) => line.includes('[cue] complete requested'));
  const before = completionLogs().length;

  // Go Home without an automatic reactivation. The cue is requested only on completion.
  adb(['shell', 'input', 'keyevent', 'KEYCODE_HOME']);
  let completedWhileAway;
  await driver.waitUntil(async () => {
    const state = await driver.queryAppState(APP_PACKAGE);
    if ((state !== 2 && state !== 3) || service()) return false;
    const completed = completionLogs().slice(before);
    if (completed.length === 0) return false;
    completedWhileAway = { state, completed };
    return true;
  }, { interval: 1_000, timeout: 45_000, timeoutMsg: 'No completion cue and service stop while the app was in the background' });
  await writeFile(resolve(process.env.E2E_ARTIFACT_DIR, 'timers-background-completion.json'), JSON.stringify({
    pid, firstStep: 'Breathe in', activeService, completedWhileAway,
  }, null, 2));

  const resumedAt = performance.now();
  await driver.activateApp(APP_PACKAGE);
  await waitForDisplayed(byId(driver, 'completion-screen'), 5_000);
  assert.ok(performance.now() - resumedAt < 15_000, 'A slow query could have observed foreground catch-up');
  await tapAfterRotation('LANDSCAPE', () => waitForDisplayed(byId(driver, 'completion-return')));
  await waitForDisplayed(byId(driver, 'library-safe-area'));
});

scenario('editor-gestures: swipe delete with UNDO, Back asks to save, hold-drag and color', { timeout: 6 * 60_000 }, async () => {
  await importFreshLibrary();
  const steps = fixture.checklists[0].items.map(({ text }) => text);
  await openEditor(firstTitle);

  // Swipe a step away, then bring it back.
  await swipeAcross(driver, byId(driver, 'step-row-0'));
  await waitForDisplayed(byText(driver, 'Step deleted'));
  await tapLabel(driver, 'Undo deleting this step');
  await waitForDisplayed(byLabel(driver, `Edit step 1: ${steps[0]}`));

  // Swipe it away again and leave: the editor asks, and Discard keeps it.
  await swipeAcross(driver, byId(driver, 'step-row-0'));
  await waitForDisplayed(byText(driver, 'Step deleted'));
  await driver.back();
  await waitForDisplayed(byText(driver, 'Save your changes?'));
  await byId(driver, 'leave-discard').click();
  await waitForDisplayed(byId(driver, 'library-safe-area'));
  await openEditor(firstTitle);
  await waitForDisplayed(byLabel(driver, `Edit step 1: ${steps[0]}`));

  // Hold the first step until it lifts, then drag it below the third.
  const first = await elementRect(driver, byId(driver, 'step-row-0'));
  const third = await elementRect(driver, byId(driver, 'step-row-2'));
  const x = Math.round(first.x + first.width * 0.4);
  await holdAndDragFromTo(
    driver,
    { x, y: Math.round(first.y + first.height / 2) },
    { x, y: Math.round(third.y + third.height * 0.8) },
  );
  await waitForDisplayed(byLabel(driver, `Edit step 3: ${steps[0]}`));

  // Pick a color on the card, then save.
  await byId(driver, 'hero-color-dot').click();
  await tapLabel(driver, 'slate');
  await byId(driver, 'save').click();
  await waitForDisplayed(byId(driver, 'library-safe-area'));
  await openEditor(firstTitle);
  await waitForDisplayed(byLabel(driver, `Edit step 1: ${steps[1]}`));
  await waitForDisplayed(byLabel(driver, 'Card color: slate. Change it'));
});

scenario('responsive: restores temporary font scale and viewport', { timeout: 4 * 60_000 }, async () => {
  await importFreshLibrary();
  presentationChanged = true;
  setDevicePresentation({ fontScale: 1.3, size: '720x1600' });
  await driver.terminateApp(APP_PACKAGE);
  await activateLibrary();
  await expectTopTitle(firstTitle);
  assert.equal(await byLabel(driver, 'New routine').isDisplayed(), true);
  assert.equal(await byLabel(driver, 'Settings').isDisplayed(), true);
  await capture(driver, '09-large-font-narrow-viewport');

  restoreDevicePresentation(presentation);
  presentationChanged = false;
  await driver.terminateApp(APP_PACKAGE);
  await activateLibrary();
  await expectTopTitle(firstTitle);
});
