# Reference build review

The standard build remains the development shell. Use `npm run build:reference`
for the isolated candidate in `apps/web/dist-reference` and
`npm run build:clinical-preview` for `apps/web/dist-clinical-preview`.
These are local review outputs. Keep them on separate origins and use clean
browser profiles so worker registrations and local data cannot cross profiles.

The reference build excludes the calculator route, its diagnostic registry
and styles. Vite rejects emitted clinical modules. The build-output tests
inspect the built assets, precache and offline route matcher. Run
`npm test -- build-output` after adding any new route or provider.

Changing the public default requires separate review of these checks, cache
migration, intended use and owner approval. Neither profile is authorized for
clinical use or deployment.
