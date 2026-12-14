// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Host, seeded, type HarnessBox } from './simHarness.tsx';
import { MyTeamHeader } from './Teams.tsx';

afterEach(cleanup);
const mount = () => {
  const box: Partial<HarnessBox> = {};
  render(<Host initial={seeded()} box={box}><MyTeamHeader /></Host>);
  return box as HarnessBox;
};
const field = () => screen.getByLabelText('Team name') as HTMLInputElement;

describe('My Team name field', () => {
  it('shows the default "My Team" as the placeholder while no name is saved', () => {
    mount();
    expect(field().value).toBe('');
    expect(field().placeholder).toBe('My Team');
  });
  it('saves on blur and on Enter, and changes only the name', () => {
    const box = mount();
    const before = box.state;
    fireEvent.change(field(), { target: { value: '  Icemen ' } });
    expect(box.state).toBe(before); // typing alone saves nothing
    fireEvent.blur(field());
    expect(box.state.teamName).toBe('Icemen');
    expect(box.state.roster).toBe(before.roster);
    expect(box.state.rosterEvents).toBe(before.rosterEvents);
    expect(box.state.txLog).toBe(before.txLog);
    expect(box.state.manual).toBe(before.manual);
    field().focus();
    fireEvent.change(field(), { target: { value: 'Zamboni' } });
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(box.state.teamName).toBe('Zamboni');
  });
  it('Escape restores the saved name; clearing the field returns to the default', () => {
    const box = mount();
    fireEvent.change(field(), { target: { value: 'Icemen' } });
    fireEvent.blur(field());
    field().focus();
    fireEvent.change(field(), { target: { value: 'Something else' } });
    fireEvent.keyDown(field(), { key: 'Escape' });
    expect(field().value).toBe('Icemen');
    expect(box.state.teamName).toBe('Icemen');
    fireEvent.change(field(), { target: { value: '   ' } });
    fireEvent.blur(field());
    expect(box.state.teamName).toBe('');
  });
});
