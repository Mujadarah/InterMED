declare const __INTERMED_ATLAS__: boolean;

export const atlasPilot =
  typeof __INTERMED_ATLAS__ !== 'undefined' && __INTERMED_ATLAS__;

if (atlasPilot) void import('./atlas-pilot.css');
