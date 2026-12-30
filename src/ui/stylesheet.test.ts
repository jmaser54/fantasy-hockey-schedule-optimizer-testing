// A brace that closes nothing makes a browser drop the whole rule that follows it, without any visible error: one silently removed the navigation row's layout from 2026-12-21 to 2026-12-26
// (docs/PROJECT_SOURCE_OF_TRUTH.md §G). The build only warns, so the stylesheet's braces are checked here.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');

describe('src/styles.css', () => {
  it('opens and closes its blocks in pairs', () => {
    // comments and quoted strings may hold braces of their own; line numbers are kept
    const code = css.replace(/\/\*[\s\S]*?\*\/|'[^'\n]*'|"[^"\n]*"/g, (m) => m.replace(/[^\n]/g, ' '));
    let depth = 0;
    const strays: number[] = [];
    code.split('\n').forEach((line, i) => {
      for (const c of line) {
        if (c === '{') depth += 1;
        else if (c === '}') {
          if (depth === 0) strays.push(i + 1);
          else depth -= 1;
        }
      }
    });
    expect({ strayClosingBraceOnLines: strays, unclosedBlocks: depth }).toEqual({ strayClosingBraceOnLines: [], unclosedBlocks: 0 });
  });

  it('keeps the hidden width-measuring table out of the page height', () => {
    // It is taller than the first 50 Player Rankings rows; positioned absolutely, it let the page scroll on into blank space (2026-12-30). The smoke test measures the page itself.
    expect(/^\.sh-cap \{([^}]*)\}/m.exec(css)?.[1]).toContain('position: fixed;');
  });
});
