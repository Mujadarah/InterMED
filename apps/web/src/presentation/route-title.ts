import { useEffect } from 'react';
import { matchPath } from 'react-router';

const SITE_TITLE_SUFFIX = 'InterMED · Development';

const ROUTE_TITLES: ReadonlyArray<readonly [string, string]> = [
  ...(import.meta.env.MODE === 'clinical-preview'
    ? [['/interactions', 'Interaction preview'] as const]
    : []),
  ['/', 'Overview'],
  ['/status', 'Development status'],
  ['/search', 'Medication search'],
  ['/favorites', 'Favorites'],
  ...(import.meta.env.MODE === 'reference'
    ? []
    : [['/calculators', 'Calculators'] as const]),
  ['/medication/:productId', 'Medication detail'],
];

/**
 * Format a page-specific document title with the unique topic first and the
 * nonclinical development shell label appended (WCAG 2.2 SC 2.4.2, G88/G127).
 */
export function formatDocumentTitle(pageTitle: string): string {
  const trimmed = pageTitle.trim();
  return trimmed ? `${trimmed} · ${SITE_TITLE_SUFFIX}` : SITE_TITLE_SUFFIX;
}

/**
 * Resolve the route-level document title for a pathname without including
 * query parameters or raw product identifiers.
 */
export function resolveRouteTitle(pathname: string): string {
  for (const [pattern, pageTitle] of ROUTE_TITLES) {
    if (matchPath(pattern, pathname) !== null) {
      return formatDocumentTitle(pageTitle);
    }
  }
  return formatDocumentTitle('Page unavailable');
}

/** Synchronize `document.title` when the active view's title changes. */
export function useDocumentTitle(title: string): void {
  useEffect(() => {
    document.title = title;
  }, [title]);
}
