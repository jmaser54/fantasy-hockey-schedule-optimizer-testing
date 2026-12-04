/** Browser-tab / history title: the current destination first, then the product name. */
export const SITE_NAME = 'Playoff Planner';

export function pageTitle(destination: string): string {
  return `${destination} · ${SITE_NAME}`;
}
