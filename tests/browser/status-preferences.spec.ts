import { expect, test } from '@playwright/test';
import { deriveStableId } from '@intermed/domain';

function syntheticProductId(key: string): string {
  const parsed = deriveStableId('MedicationProduct', 'synthetic-source', key);
  if (!parsed.ok) throw new Error(`Could not derive synthetic id for ${key}`);
  return parsed.id;
}

function buildBackupPayload(
  exportedAt: string,
  favoriteKeys: readonly string[],
) {
  return {
    format: 'intermed-preferences',
    version: 1,
    exportedAt,
    favorites: favoriteKeys.map((key, index) => ({
      productId: syntheticProductId(key),
      createdAt: `2026-11-0${index + 1}T08:00:00.000Z`,
      lastKnownDisplayName: `Synthetic ${key}`,
      lastKnownDatasetVersionId: null,
      status: 'available',
    })),
    recentSearches: [],
  };
}

test.describe('status page local preferences visibility', () => {
  test('places Local preferences before Diagnostics and Install instructions in DOM, layout, and keyboard order', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByRole('link', { name: 'Development status' }).click();
    await expect(page).toHaveURL(/\/status$/);

    const statusHeading = page.getByRole('heading', {
      name: 'Development status',
      level: 1,
    });
    await expect(statusHeading).toBeVisible();
    await expect(statusHeading).toBeFocused();

    // Verify heading hierarchy and order without skipped levels.
    const headings = await page
      .locator(
        'main section[aria-labelledby="status-title"] h1, main section[aria-labelledby="status-title"] h2, main section[aria-labelledby="status-title"] h3',
      )
      .evaluateAll((elements) =>
        elements.map((element) => ({
          level: Number(element.tagName.slice(1)),
          text: element.textContent?.trim() ?? '',
        })),
      );
    expect(headings).toEqual([
      { level: 1, text: 'Development status' },
      { level: 2, text: 'Local medication dataset' },
      { level: 2, text: 'Local preferences' },
      { level: 2, text: 'Diagnostics' },
      { level: 2, text: 'Install the development shell' },
    ]);

    const datasetRegion = page.getByRole('region', {
      name: 'Local medication dataset',
      exact: true,
    });
    const preferencesRegion = page.getByRole('region', {
      name: 'Local preferences',
      exact: true,
    });
    const diagnosticsRegion = page.getByRole('region', {
      name: 'Diagnostics',
      exact: true,
    });
    const installHeading = page.getByRole('heading', {
      name: 'Install the development shell',
      level: 2,
    });

    await expect(datasetRegion).toBeVisible();
    await expect(preferencesRegion).toBeVisible();
    await expect(diagnosticsRegion).toBeVisible();
    await expect(installHeading).toBeVisible();

    const datasetBox = await datasetRegion.boundingBox();
    const preferencesBox = await preferencesRegion.boundingBox();
    const diagnosticsBox = await diagnosticsRegion.boundingBox();
    const installBox = await installHeading.boundingBox();
    expect(datasetBox).not.toBeNull();
    expect(preferencesBox).not.toBeNull();
    expect(diagnosticsBox).not.toBeNull();
    expect(installBox).not.toBeNull();

    // Local preferences appears immediately after Local medication dataset and
    // above both Diagnostics and Install instructions.
    expect(preferencesBox!.y).toBeGreaterThan(datasetBox!.y);
    expect(preferencesBox!.y).toBeLessThan(diagnosticsBox!.y);
    expect(diagnosticsBox!.y).toBeLessThan(installBox!.y);

    // Keyboard focus order reaches Local preferences actions before Diagnostics.
    const downloadPreferences = preferencesRegion.getByRole('button', {
      name: 'Download preferences',
    });
    const restoreFavorites = preferencesRegion.getByRole('button', {
      name: 'Restore favorites',
    });
    const clearRecent = preferencesRegion.getByRole('button', {
      name: 'Clear recent searches',
    });
    const clearAll = preferencesRegion.getByRole('button', {
      name: 'Clear all local data',
    });
    const copyDiagnostics = diagnosticsRegion.getByRole('button', {
      name: 'Copy diagnostics',
    });

    const expectedTabSequence = [
      downloadPreferences,
      restoreFavorites,
      clearRecent,
      clearAll,
      copyDiagnostics,
    ];
    for (const target of expectedTabSequence) {
      await page.keyboard.press('Tab');
      await expect(target).toBeFocused();
    }
  });

  test('keeps Local preferences accessible and free of horizontal overflow on narrow 320px layouts', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/status');

    const preferencesRegion = page.getByRole('region', {
      name: 'Local preferences',
      exact: true,
    });
    const diagnosticsRegion = page.getByRole('region', {
      name: 'Diagnostics',
      exact: true,
    });
    await expect(preferencesRegion).toBeVisible();
    await expect(diagnosticsRegion).toBeVisible();

    const preferencesBox = await preferencesRegion.boundingBox();
    const diagnosticsBox = await diagnosticsRegion.boundingBox();
    expect(preferencesBox).not.toBeNull();
    expect(diagnosticsBox).not.toBeNull();
    expect(preferencesBox!.y).toBeLessThan(diagnosticsBox!.y);

    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);

    const buttons = preferencesRegion.getByRole('button');
    await expect(buttons).toHaveCount(4);
    for (let index = 0; index < 4; index += 1) {
      const box = await buttons.nth(index).boundingBox();
      expect(box).not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.x + box!.width).toBeLessThanOrEqual(320.5);
    }
  });

  test('preserves prior status announcements and keyboard confirmation semantics', async ({
    page,
  }) => {
    await page.goto('/status');

    const datasetRegion = page.getByRole('region', {
      name: 'Local medication dataset',
      exact: true,
    });
    await expect(datasetRegion.getByRole('status')).toContainText(
      'No medication dataset has been downloaded into this browser.',
    );

    const preferencesRegion = page.getByRole('region', {
      name: 'Local preferences',
      exact: true,
    });
    const statusRegion = preferencesRegion.getByRole('status');
    await expect(statusRegion).toHaveCount(1);
    await expect(statusRegion).toHaveText('');
    expect(
      await statusRegion.evaluate(
        (element) => window.getComputedStyle(element).display,
      ),
    ).not.toBe('none');

    const downloadPreferencesPromise = page.waitForEvent('download');
    await preferencesRegion
      .getByRole('button', { name: 'Download preferences' })
      .click();
    const preferencesDownload = await downloadPreferencesPromise;
    expect(preferencesDownload.suggestedFilename()).toMatch(
      /^intermed-preferences-\d{4}-\d{2}-\d{2}\.json$/,
    );
    await expect(preferencesRegion.getByRole('status')).toHaveText(
      'Preferences downloaded.',
    );

    const clearRecentButton = preferencesRegion.getByRole('button', {
      name: 'Clear recent searches',
    });
    await clearRecentButton.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('alertdialog', {
      name: 'Clear recent searches?',
    });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(clearRecentButton).toBeFocused();

    const diagnosticsRegion = page.getByRole('region', {
      name: 'Diagnostics',
      exact: true,
    });
    const downloadDiagnosticsPromise = page.waitForEvent('download');
    await diagnosticsRegion
      .getByRole('button', { name: 'Download diagnostics JSON' })
      .click();
    const diagnosticsDownload = await downloadDiagnosticsPromise;
    expect(diagnosticsDownload.suggestedFilename()).toMatch(
      /^intermed-diagnostics-\d{4}-\d{2}-\d{2}\.json$/,
    );
    await expect(diagnosticsRegion.getByRole('status')).toHaveText(
      'Diagnostics downloaded.',
    );
  });

  test('short-circuits 0-favorite backups and restores non-empty backups with file identity metadata', async ({
    page,
  }) => {
    await page.goto('/status');

    const preferencesRegion = page.getByRole('region', {
      name: 'Local preferences',
      exact: true,
    });
    const statusRegion = preferencesRegion.getByRole('status');
    const restoreButton = preferencesRegion.getByRole('button', {
      name: 'Restore favorites',
    });
    const fileInput = preferencesRegion.getByLabel(
      'Choose InterMED preferences backup file',
    );
    expect(
      await statusRegion.evaluate((el) => el.closest('[aria-busy]') !== null),
    ).toBe(false);

    // 0-favorite backup announces immediately without opening a confirmation dialog.
    const emptyBackup = buildBackupPayload('2026-12-01T10:00:00.000Z', []);
    await fileInput.setInputFiles({
      name: 'intermed-preferences-empty.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(emptyBackup)),
    });
    await expect(statusRegion).toHaveText(
      'Backup contained 0 favorites. No favorites were changed.',
    );
    await expect(page.getByRole('alertdialog')).toHaveCount(0);

    // Non-empty backup with a long filename and duplicate wraps cleanly without overflow.
    const longFileName =
      'intermed-preferences-2026-12-01-very-long-unbroken-backup-filename-check.json';
    const populatedBackup = buildBackupPayload('2026-12-01T10:00:00.000Z', [
      'SP-FICTIVOL',
      'SP-PLACEBEX',
      'SP-FICTIVOL',
    ]);
    await restoreButton.focus();
    await fileInput.setInputFiles({
      name: longFileName,
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(populatedBackup)),
    });

    const restoreDialog = page.getByRole('alertdialog', {
      name: 'Restore medication favorites?',
    });
    await expect(restoreDialog).toBeVisible();
    await expect(restoreDialog).toContainText(`File: ${longFileName}`);
    await expect(restoreDialog).toContainText(
      'Exported: Dec 1, 2026, 10:00 UTC',
    );
    await expect(restoreDialog).toContainText(
      'This backup contains 2 medication favorites (1 duplicate entry in the file ignored): 2 new will be added and 0 already saved will be kept unchanged. Recent searches are not imported.',
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    expect(
      await restoreDialog.evaluate(
        (dialog) => dialog.scrollWidth <= dialog.clientWidth,
      ),
    ).toBe(true);

    await restoreDialog
      .getByRole('button', { name: 'Restore favorites' })
      .click();
    await expect(restoreDialog).toHaveCount(0);
    await expect(statusRegion).toHaveText(
      'Restored 2 medication favorites (0 already saved kept unchanged).',
    );
    await expect(restoreButton).toBeFocused();

    // Re-selecting the same backup reports 0 new and 2 already saved; Cancel returns focus.
    await fileInput.setInputFiles({
      name: longFileName,
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(populatedBackup)),
    });
    await expect(restoreDialog).toBeVisible();
    await expect(restoreDialog).toContainText(
      '2 medication favorites (1 duplicate entry in the file ignored): 0 new will be added and 2 already saved will be kept unchanged.',
    );
    await restoreDialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(restoreDialog).toHaveCount(0);
    await expect(restoreButton).toBeFocused();
  });
});
