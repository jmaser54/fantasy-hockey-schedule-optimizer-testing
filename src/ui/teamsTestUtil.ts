import { fireEvent, screen } from '@testing-library/react';

/** Selects a team on the unified Teams page by its name (My Team or a saved Opponent Team). */
export function selectTeam(name: string) {
  const select = screen.getByLabelText('Team') as HTMLSelectElement;
  const option = [...select.options].find((o) => o.text === name || o.text.startsWith(`${name} (`));
  if (!option) throw new Error(`No team “${name}” in the selector: ${[...select.options].map((o) => o.text).join(' | ')}`);
  fireEvent.change(select, { target: { value: option.value } });
}
