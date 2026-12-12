import { Link } from 'react-router';
import {
  unavailableInteractionService,
  type InteractionService,
} from '../application/interactions';

/**
 * Drug-interaction checking route.
 * Phase 1 renders an honest unavailable state without blocking medication
 * catalogue search or detail browsing. Phase 2 discloses the configured
 * provider's availability mode (`offline-licensed` vs `online-only`), rights
 * status, and coverage limits.
 */
export function InteractionsPage({
  interactions = unavailableInteractionService,
}: {
  interactions?: InteractionService | undefined;
}) {
  const descriptor = interactions.describeProvider();
  const available = descriptor.rightsStatus === 'permitted';

  return (
    <section
      className="interactions-page"
      aria-labelledby="interactions-title"
      data-testid="interactions-page"
    >
      <h1 id="interactions-title" tabIndex={-1}>
        Drug-interaction checking
      </h1>
      {!available ? (
        <div role="status" className="scope-note">
          <h2>Interaction checking is currently unavailable</h2>
          <p>
            This release provides the offline Romanian medication catalogue and
            links to official regulatory documents (RCP/SmPC). Automated
            drug-interaction checking is not enabled until a rights-cleared
            clinical interaction source and clinician-reviewed ingredient
            crosswalk are approved.
          </p>
          <p>
            Unavailability of interaction checking does not mean a medication
            combination is safe. Always verify interactions using the official
            RCP/SmPC and approved clinical references.
          </p>
          <dl className="status-list">
            <div>
              <dt>Status</dt>
              <dd>Unavailable (no approved interaction provider)</dd>
            </div>
            <div>
              <dt>Rights status</dt>
              <dd>{descriptor.rightsStatus}</dd>
            </div>
          </dl>
        </div>
      ) : (
        <div className="scope-note">
          <h2>Configured interaction provider</h2>
          <dl className="status-list">
            <div>
              <dt>Provider</dt>
              <dd>{descriptor.providerId}</dd>
            </div>
            <div>
              <dt>Source version</dt>
              <dd>{descriptor.sourceVersion}</dd>
            </div>
            <div>
              <dt>Availability mode</dt>
              <dd>
                {descriptor.availability === 'offline-licensed'
                  ? 'Offline-licensed snapshot'
                  : 'Online-only server proxy (responses are not cached offline)'}
              </dd>
            </div>
            <div>
              <dt>Rights status</dt>
              <dd>{descriptor.rightsStatus}</dd>
            </div>
          </dl>
          <p>
            No reported interaction record is never proof that a combination is
            safe. Unmapped ingredients, unsupported clinical contexts, and
            source coverage limits are always disclosed.
          </p>
        </div>
      )}
      <p>
        <Link to="/search" tabIndex={0}>
          Browse medication catalogue
        </Link>
      </p>
    </section>
  );
}
