import { Component, lazy } from 'react';
import type { ReactNode } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import type { AppServices } from '../application/services';

// Both medication route pages are heavy and not needed for the shell's first
// paint. Loading them lazily keeps the initial JavaScript small; each route
// chunk is still precached by the public shell, so it loads offline after
// first visit.
export const MedicationSearchPage = lazy(() =>
  import('./MedicationSearchPage').then((module) => ({
    default: module.MedicationSearchPage,
  })),
);
export const MedicationDetailPage = lazy(() =>
  import('./MedicationDetailPage').then((module) => ({
    default: module.MedicationDetailPage,
  })),
);

/**
 * Calm placeholder while a lazily loaded route chunk arrives.
 * Announces politely, occupies the content area the route fills so the shell
 * does not jump, and never moves focus: the rendered route heading takes focus
 * once it appears.
 */
export function RouteLoading() {
  return (
    <section className="route-loading" data-route-loading="" aria-busy="true">
      <p role="status">Loading…</p>
    </section>
  );
}

export function MedicationDetailRoute({ services }: { services: AppServices }) {
  const { productId } = useParams();
  return (
    <MedicationDetailPage
      productId={productId ?? ''}
      dataset={services.dataset}
      detail={services.medicationDetail}
      preferences={services.preferences}
    />
  );
}

/**
 * Reload the document without letting a test stub reach `window`: the app path
 * reloads, and a caller may supply its own callback to observe the intent.
 */
function reloadPage(reload: () => void): void {
  if (reload === defaultReload) window.location.reload();
  else reload();
}

const defaultReload = () => window.location.reload();

export interface RouteErrorBoundaryProps {
  children: ReactNode;
  /** Test seam: called instead of the real reload. */
  reload?: (() => void) | undefined;
  statusLinkLabel?: string;
}

interface RouteErrorBoundaryState {
  failed: boolean;
}

/**
 * Recovery screen for a route whose chunk could not be loaded. `Suspense`
 * has no opinion about a rejected `import()`, so a failed lazy chunk used to
 * blank the app. This keeps the header, navigation and footer usable and
 * offers a way back in, and it logs nothing: neither the failure reason nor
 * any product data belongs in the console.
 */
class Boundary extends Component<
  RouteErrorBoundaryProps,
  RouteErrorBoundaryState
> {
  override state: RouteErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): RouteErrorBoundaryState {
    return { failed: true };
  }

  override componentDidCatch(): void {
    // Deliberately silent: no error details, no product data, no telemetry.
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <section className="route-error" aria-labelledby="route-error-title">
        <h1 id="route-error-title" tabIndex={-1}>
          This page could not be loaded
        </h1>
        <p>
          Part of this app is unavailable in this browser right now. Its files
          may have been removed while you were offline. This is not a data
          problem and nothing you were looking at was changed.
        </p>
        <p>
          <button
            type="button"
            onClick={() => reloadPage(this.props.reload ?? defaultReload)}
          >
            Reload
          </button>{' '}
          <Link to="/status" tabIndex={0}>
            {this.props.statusLinkLabel ?? 'Check development status'}
          </Link>
        </p>
      </section>
    );
  }
}

/** Boundary keyed by route, so a route change resets a shown failure. */
export function RouteErrorBoundary({
  reload,
  statusLinkLabel,
  children,
}: RouteErrorBoundaryProps) {
  const { pathname } = useLocation();
  return (
    <Boundary
      key={pathname}
      reload={reload}
      {...(statusLinkLabel !== undefined ? { statusLinkLabel } : {})}
    >
      {children}
    </Boundary>
  );
}
