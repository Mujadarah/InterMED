// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  formatDocumentTitle,
  resolveRouteTitle,
  useDocumentTitle,
} from './route-title';

afterEach(() => {
  cleanup();
  document.title = '';
});

it('formats page titles with the unique topic first and development suffix appended', () => {
  expect(formatDocumentTitle('Overview')).toBe(
    'Overview · InterMED · Development',
  );
  expect(formatDocumentTitle('  Development status  ')).toBe(
    'Development status · InterMED · Development',
  );
  expect(formatDocumentTitle('   ')).toBe('InterMED · Development');
});

it.each([
  ['/', 'Overview · InterMED · Development'],
  ['/status', 'Development status · InterMED · Development'],
  ['/search', 'Medication search · InterMED · Development'],
  ['/favorites', 'Favorites · InterMED · Development'],
  ['/calculators', 'Calculators · InterMED · Development'],
  ['/medication/SP-SYNTHETIC-1', 'Medication detail · InterMED · Development'],
  ['/unknown', 'Page unavailable · InterMED · Development'],
  [
    '/medication/SP-SYNTHETIC-1/extra',
    'Page unavailable · InterMED · Development',
  ],
])('resolves %s to %s without exposing identifiers', (pathname, expected) => {
  expect(resolveRouteTitle(pathname)).toBe(expected);
  expect(resolveRouteTitle(pathname)).not.toContain('SP-SYNTHETIC-1');
});

it('writes document.title when the hook title changes', () => {
  function Harness({ title }: { title: string }) {
    useDocumentTitle(title);
    return null;
  }

  const { rerender } = render(
    <Harness title="Overview · InterMED · Development" />,
  );
  expect(document.title).toBe('Overview · InterMED · Development');

  rerender(<Harness title="Calculators · InterMED · Development" />);
  expect(document.title).toBe('Calculators · InterMED · Development');
});

it('labels only the hosted ANMDMR build Shell Test', () => {
  try {
    vi.stubEnv('MODE', 'shell-test-anmdmr');
    expect(resolveRouteTitle('/search')).toBe(
      'Medication search · InterMED · Shell Test',
    );
    vi.stubEnv('MODE', 'shell-test-catalogue');
    expect(resolveRouteTitle('/search')).toBe(
      'Medication search · InterMED · Development',
    );
  } finally {
    vi.unstubAllEnvs();
  }
});
