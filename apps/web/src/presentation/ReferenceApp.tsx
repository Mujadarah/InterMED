import type { AppServices } from '../application/services';
import { Link, NavLink, Route, Routes, useLocation } from 'react-router';
import { Suspense, useEffect, useRef } from 'react';
import type { ShellController } from '../application/shell';
import { developmentShell } from '../application/shell';
import { DatasetStatus } from './DatasetStatus';
import { DiagnosticsSectionCore } from './DiagnosticsSectionCore';
import { FavoritesPage } from './FavoritesPage';
import { LocalPreferencesSettings } from './LocalPreferencesSettings';
import { RouteFocusContext, useRouteFocus } from './route-focus';
import {
  MedicationDetailRoute,
  MedicationSearchPage,
  RouteErrorBoundary,
  RouteLoading,
} from './RouteShell';
import { ShellStatus } from './ShellStatus';

/**
 * Public non-device medication reference library shell (`reference` profile).
 *
 * Compiled without calculator routes, calculator formulas, or interaction
 * checking modules. Copy is audited to make only simple library-retrieval
 * claims (no diagnostic, therapeutic, or clinical decision-support claims).
 */
export function ReferenceApp({
  services,
  shell = developmentShell,
}: {
  services: AppServices;
  shell?: ShellController;
}) {
  const { pathname } = useLocation();
  const main = useRef<HTMLElement>(null);
  const previousPath = useRef(pathname);
  const routeFocus = useRouteFocus();
  useEffect(() => {
    if (previousPath.current !== pathname) {
      const heading =
        main.current?.querySelector<HTMLElement>('h1[tabindex="-1"]');
      if (heading) heading.focus();
      else {
        routeFocus.request();
        main.current?.focus();
      }
    }
    previousPath.current = pathname;
  }, [pathname, routeFocus]);

  return (
    <div className="shell">
      <a className="skip-link" href="#content" tabIndex={0}>
        Skip to content
      </a>
      <header className="header">
        <Link
          className="brand"
          to="/"
          aria-label="InterMED overview"
          tabIndex={0}
        >
          InterMED
        </Link>
        <p className="development-notice">
          Medication reference library · Not a medical device
        </p>
        <nav aria-label="Main navigation">
          <NavLink to="/" end tabIndex={0}>
            Overview
          </NavLink>
          <NavLink to="/search" tabIndex={0}>
            Medication search
          </NavLink>
          <NavLink to="/favorites" tabIndex={0}>
            Favorites
          </NavLink>
          <NavLink to="/status" tabIndex={0}>
            Library status
          </NavLink>
        </nav>
      </header>
      <main ref={main} id="content" tabIndex={-1}>
        <RouteFocusContext.Provider value={routeFocus}>
          <RouteErrorBoundary statusLinkLabel="Check library status">
            <Suspense fallback={<RouteLoading />}>
              <Routes>
                <Route
                  path="/"
                  element={
                    <section className="intro" aria-labelledby="overview-title">
                      <h1 id="overview-title" tabIndex={-1}>
                        InterMED Medication Reference
                      </h1>
                      <p className="lead">
                        Offline-first Romanian medication reference library.
                      </p>
                      <p>
                        Look up Romanian commercial medication products, active
                        ingredients, and official source document links from a
                        catalogue stored in this browser.
                      </p>
                      <div className="scope-note">
                        <h2>Library retrieval scope</h2>
                        <p>
                          This application performs simple search and unaltered
                          display of medication catalogue records and official
                          source links. It does not perform patient-specific
                          calculations, rank treatments, or provide medical
                          advice.
                        </p>
                        <Link to="/search" tabIndex={0}>
                          Search local medication catalogue
                        </Link>
                        <br />
                        <Link to="/status" tabIndex={0}>
                          View library status and storage
                        </Link>
                      </div>
                      <p className="mode-label">{services.info.label}</p>
                    </section>
                  }
                />
                <Route
                  path="/status"
                  element={
                    <section aria-labelledby="status-title">
                      <h1 id="status-title" tabIndex={-1}>
                        Library status
                      </h1>
                      <p className="lead">Offline medication reference shell</p>
                      <p>
                        Local medication search reads only from an active
                        catalogue stored in this browser. No patient data is
                        collected or stored.
                      </p>
                      <dl className="status-list">
                        <div>
                          <dt>Medication catalogue</dt>
                          <dd>Local browser catalogue, when available</dd>
                        </div>
                        <div>
                          <dt>Offline use and installation</dt>
                          <dd>Public reference shell, after caching</dd>
                        </div>
                        <div>
                          <dt>Patient information</dt>
                          <dd>No collection or storage</dd>
                        </div>
                      </dl>
                      <DatasetStatus dataset={services.dataset} />
                      <DiagnosticsSectionCore
                        dataset={services.dataset}
                        shell={shell}
                        schemaVersion={services.localStoreSchemaVersion ?? null}
                        runtimeMode={services.runtimeMode ?? 'mock'}
                        releaseProfile="reference"
                      />
                      <p>
                        This build uses contributor mock mode without accounts
                        or cloud connections. Published reference catalogues
                        require permitted source rights and version approval.
                      </p>
                      <h2>Install the reference app</h2>
                      <p>
                        iPhone/iPad Safari: Share → Add to Home Screen. If
                        offered, enable Open as Web App, then Add.
                      </p>
                      <p>
                        On other browsers, use Install reference app when this
                        browser offers it. Otherwise check its address-bar or
                        menu installation option. Some browsers offer no
                        installation; you can continue in a tab. Installation
                        flows differ.
                      </p>
                      <p>
                        Connect first and wait for “Shell available offline”. A
                        brand-new offline visit cannot load this page without a
                        previously cached worker. Installing does not download
                        medications.
                      </p>
                      <p>
                        Private mode, quota limits or browser eviction can
                        remove or restrict storage. Installed and tab modes may
                        use different storage. Offline availability is checked
                        now, not guaranteed permanently.
                      </p>
                      <p>
                        Temporary artwork: original I monogram, not approved
                        final branding.
                      </p>
                      <LocalPreferencesSettings
                        preferences={services.preferences}
                      />
                    </section>
                  }
                />
                <Route
                  path="/search"
                  element={
                    <MedicationSearchPage
                      dataset={services.dataset}
                      search={services.medicationSearch}
                      preferences={services.preferences}
                    />
                  }
                />
                <Route
                  path="/favorites"
                  element={
                    <FavoritesPage
                      dataset={services.dataset}
                      preferences={services.preferences}
                    />
                  }
                />
                <Route
                  path="/medication/:productId"
                  element={<MedicationDetailRoute services={services} />}
                />
                <Route
                  path="*"
                  element={
                    <section>
                      <h1 tabIndex={-1}>Page unavailable</h1>
                      <p>
                        This route is not part of the InterMED medication
                        reference library.
                      </p>
                      <Link to="/" tabIndex={0}>
                        Return to overview
                      </Link>
                    </section>
                  }
                />
              </Routes>
            </Suspense>
          </RouteErrorBoundary>
        </RouteFocusContext.Provider>
        <ShellStatus shell={shell} profile="reference" />
      </main>
      <footer>
        <p>
          InterMED Medication Reference is a library-retrieval tool for
          medication catalogue records and official source links. No patient
          data or cloud services are used in this build.
        </p>
      </footer>
    </div>
  );
}
