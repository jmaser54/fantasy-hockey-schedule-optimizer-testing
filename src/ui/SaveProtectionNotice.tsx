/**
 * The notices about protected saved data (owner request 2026-12-26; src/state/saveProtection.ts). `PausedNotice`: the stored data could not be read, or is from a newer version, so saving is paused
 * until the user chooses. `KeptCopyNotice`: an earlier save was kept as a copy; it can be downloaded, and put back once this version can read it in full.
 */
import { useMemo, useState } from 'react';
import { STORAGE_KEY, readSave, releaseStored } from '../state/appState.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { keepCopy, keptCopies, type ProtectedSave } from '../state/saveProtection.ts';

const SEEN_KEY = `${STORAGE_KEY}:kept-seen`;

function download(raw: string) {
  const url = URL.createObjectURL(new Blob([raw], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'playoff-planner-saved-data.json';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const WHY = {
  unreadable: 'Your saved data couldn’t be read.',
  newer: 'Your saved data is from a newer version of Playoff Planner. Refresh the page to get the latest version.',
  partial: 'Some of your saved data couldn’t be read, and your browser has no room for a copy of it.',
};

export function PausedNotice({ held, onReleased }: { held: ProtectedSave; onReleased: () => void }) {
  const [noRoom, setNoRoom] = useState(held.reason === 'partial');
  // The text itself, not a flag: another tab may store something else meanwhile, which has then not been downloaded.
  const [saved, setSaved] = useState<string>();
  const downloaded = saved === held.raw;
  const [asking, setAsking] = useState(false);
  const go = () => {
    if (releaseStored(held.raw)) return onReleased();
    setNoRoom(true);
    if (downloaded) setAsking(true);
  };
  const replace = () => {
    setAsking(false);
    releaseStored(held.raw, true);
    onReleased();
  };
  return (
    <div className="notice error" role="alert" style={{ marginBottom: 12 }}>
      <b>{WHY[held.reason]}</b> It hasn’t been changed or deleted. Saving is paused to protect it, so changes you make now won’t be kept unless you choose to continue.
      {noRoom && <p style={{ margin: '4px 0 0' }}>Your browser has no room to keep a copy. Download one first, then continue.</p>}
      <div className="notice-actions">
        {held.reason === 'newer' && <button type="button" className="btn small" onClick={() => globalThis.location.reload()}>Refresh Page</button>}
        <button type="button" className="btn small" onClick={() => { download(held.raw); setSaved(held.raw); }}>Download Copy</button>
        <button type="button" className="btn small" disabled={noRoom && !downloaded} onClick={go}>{noRoom ? 'Continue' : 'Keep a Copy and Continue'}</button>
      </div>
      {asking && downloaded && (
        <ConfirmDialog
          title="Replace your saved data?"
          message="Your browser has no room for a copy, so the file you downloaded will be the only one."
          actions={[{ label: 'Cancel', run: () => setAsking(false) }, { label: 'Continue', look: 'danger', run: replace }]}
        />
      )}
    </div>
  );
}

const read = (key: string): string | null => {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
};

export function KeptCopyNotice({ onRestored }: { onRestored: () => void }) {
  const [seen, setSeen] = useState(() => read(SEEN_KEY));
  const [failed, setFailed] = useState(false);
  /** The copy the user was asked about: a newer copy kept by another tab meanwhile must not be put back in its place. */
  const [asking, setAsking] = useState<string | null>(null);
  const key = keptCopies(STORAGE_KEY).at(-1);
  // Can be put back once this version reads all of it (after a rollback was undone, say).
  const copy = useMemo(() => {
    const raw = key ? read(key) : null;
    return raw !== null ? { raw, usable: !readSave(raw).protect } : null;
  }, [key]);
  if (!key || !copy) return null;
  const id = `${key}${copy.usable ? ':usable' : ''}`; // dismissed as not usable, it shows once more when it becomes usable
  if (seen === id) return null;
  const restore = (raw: string) => {
    setAsking(null);
    const now = read(STORAGE_KEY); // read now, not when asked: another tab may have saved since
    try {
      if (now !== null && !keepCopy(STORAGE_KEY, now)) return setFailed(true);
      globalThis.localStorage.setItem(STORAGE_KEY, raw);
      onRestored();
    } catch {
      setFailed(true);
    }
  };
  const dismiss = () => {
    try {
      globalThis.localStorage.setItem(SEEN_KEY, id);
    } catch {
      /* dismissed for this visit only */
    }
    setSeen(id);
  };
  return (
    <div className="notice" role="status" style={{ marginBottom: 12 }}>
      {copy.usable ? 'A copy of your earlier saved data is kept in this browser. You can put it back.' : 'Some of your earlier saved data couldn’t be used, so a full copy of it is kept in this browser.'}
      {failed && <p style={{ margin: '4px 0 0' }}>Your browser has no room for a copy of your current data, so nothing was changed.</p>}
      <div className="notice-actions">
        {copy.usable && <button type="button" className="btn small" onClick={() => setAsking(copy.raw)}>Restore</button>}
        <button type="button" className="btn small" onClick={() => download(copy.raw)}>Download Copy</button>
        <button type="button" className="btn small ghost" onClick={dismiss}>Dismiss</button>
      </div>
      {asking !== null && (
        <ConfirmDialog
          title="Put back this saved data?"
          message="It replaces what the app has now. A copy of your current data is kept first."
          actions={[{ label: 'Cancel', run: () => setAsking(null) }, { label: 'Restore', look: 'primary', run: () => restore(asking) }]}
        />
      )}
    </div>
  );
}
