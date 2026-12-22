// @vitest-environment jsdom
import { render, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PlayerName } from './PlayerCard.tsx';
import { TwoLineName } from './Schedule.tsx';

afterEach(cleanup);

describe('PlayerName label prop (Team Schedule only)', () => {
  it('without a label every other screen still shows the plain name', () => {
    const { container } = render(<PlayerName nhlId={undefined} name="Connor Bedard" />);
    expect(container.textContent).toBe('Connor Bedard');
    expect(container.querySelector('.sg-first')).toBeNull();
  });
  it('with a label the label is shown instead', () => {
    const { container } = render(<PlayerName nhlId={undefined} name="Connor Bedard" label={<b>Connor</b>} />);
    expect(container.textContent).toBe('Connor');
  });
});

describe('TwoLineName', () => {
  const lines = (name: string) => {
    const { container } = render(<TwoLineName name={name} />);
    const r = [container.querySelector('.sg-first')!.textContent, container.querySelector('.sg-last')!.textContent];
    cleanup();
    return r;
  };
  it('first name on line one, everything after the first space on line two', () => {
    expect(lines('Connor Bedard')).toEqual(['Connor', 'Bedard']);
    expect(lines("Charle-Edouard D'Astous")).toEqual(['Charle-Edouard', "D'Astous"]);
    expect(lines('Michael Brandsegg-Nygård')).toEqual(['Michael', 'Brandsegg-Nygård']);
    expect(lines('A.J. Greer')).toEqual(['A.J.', 'Greer']);
    expect(lines('Alex Vlasic Jr.')).toEqual(['Alex', 'Vlasic Jr.']);
  });
  it('a one-word name keeps line two empty (still two lines)', () => {
    expect(lines('Madonna')).toEqual(['Madonna', '']);
  });
});
