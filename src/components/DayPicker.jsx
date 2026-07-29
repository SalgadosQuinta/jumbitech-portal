import { useState, useRef, useEffect } from 'react';
import { DAY_TYPES, dayTypeMeta } from '../lib/dates';

// A styled replacement for a native <select> inside a calendar cell.
// Renders the current state as a pill; clicking opens a small menu.
// Closes on outside click, Escape, or selection.
export default function DayPicker({ value, onChange, disabled }) {
  const [open, setOpen] = useState(false);
  const [flip, setFlip] = useState(false);
  const ref = useRef(null);
  const meta = dayTypeMeta(value);

  useEffect(() => {
    if (!open) return;
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // Open upwards when there is not enough room below.
  function toggle() {
    if (disabled) return;
    if (!open && ref.current) {
      const r = ref.current.getBoundingClientRect();
      setFlip(window.innerHeight - r.bottom < 240);
    }
    setOpen((o) => !o);
  }

  function choose(key) {
    onChange(key || null);
    setOpen(false);
  }

  return (
    <div className="daypick" ref={ref}>
      <button type="button" className={`daypick-trigger ${value ? 'set' : ''}`}
              onClick={toggle} disabled={disabled}
              aria-haspopup="listbox" aria-expanded={open}>
        <span>{meta ? meta.short : 'Set'}</span>
        <svg width="8" height="5" viewBox="0 0 8 5" aria-hidden="true">
          <path d="M0 0h8L4 5z" fill="currentColor" />
        </svg>
      </button>

      {open && (
        <div className={`daypick-menu ${flip ? 'flip' : ''}`} role="listbox">
          {DAY_TYPES.map((t) => (
            <button type="button" key={t.key} role="option" aria-selected={value === t.key}
                    className={`daypick-option opt-${t.key} ${value === t.key ? 'active' : ''}`}
                    onClick={() => choose(t.key)}>
              <span className="dot" aria-hidden="true" />
              {t.label}
            </button>
          ))}
          {value && (
            <button type="button" className="daypick-option clear" onClick={() => choose(null)}>
              <span className="dot" aria-hidden="true" />
              Clear
            </button>
          )}
        </div>
      )}
    </div>
  );
}
