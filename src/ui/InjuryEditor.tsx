import { HEALTHY, INJURY_CHOICES, injuryBadge, injuryLabel, reportedStatusOf, setInjuryOverride } from '../domain/injury.ts';
import type { Player } from '../domain/types.ts';
import { useApp } from './context.ts';

/**
 * The one place a player's injury status is edited (2026-12-15), at the foot of the Player Card's header wherever the card opens. It writes only the user's manual status
 * (`injuryOverrides`); it never touches IR placement, rosters or lineups. Kept apart from PlayerCard.tsx, which makes no roster changes at all.
 */
export function InjuryEditor({ player }: { player: Player }) {
  const { state, dispatch } = useApp();
  const reported = reportedStatusOf(player);
  const manual = player.injurySource === 'manual';
  const choices = [...INJURY_CHOICES, ...(player.injuryStatus && !INJURY_CHOICES.some((c) => c.status === player.injuryStatus) ? [{ status: player.injuryStatus, label: injuryLabel(player.injuryStatus) }] : [])];
  return (
    <div className="card-injury" role="group" aria-label="Injury status">
      <label htmlFor="card-injury-status">Injury</label>
      <select id="card-injury-status" value={player.injuryStatus ?? HEALTHY} onChange={(e) => dispatch({ type: 'setInjuryOverrides', overrides: setInjuryOverride(state.injuryOverrides, player, e.target.value) })}>
        {choices.map((c) => (
          <option key={c.status} value={c.status}>{c.label}</option>
        ))}
      </select>
      <span className="card-injury-src" title="A status you set stays until you restore ESPN’s; data refreshes never change it. An injury never moves a player to IR.">
        {manual ? `Set by you · ESPN: ${reported ? injuryBadge(reported) : 'no injury'}` : player.injuryStatus ? 'From ESPN' : 'No injury reported'}
      </span>
      {manual && (
        <button type="button" className="btn small ghost" onClick={() => dispatch({ type: 'setInjuryOverrides', overrides: setInjuryOverride(state.injuryOverrides, player, null) })}>Use ESPN</button>
      )}
    </div>
  );
}
