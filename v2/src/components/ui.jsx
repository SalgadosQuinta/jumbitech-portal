import { STATUS } from '../lib/periods';

export function Brand({ dark }) {
  return (
    <div className={`brand ${dark ? 'dark' : ''}`}>
      <img src="./logo.png" alt="" width="36" height="36" />
      <span>Jumbi<b>Tech</b> Portal</span>
    </div>
  );
}

export function Notice({ tone = 'neutral', children }) {
  return <div className={`notice ${tone}`} role={tone === 'bad' ? 'alert' : 'status'}>{children}</div>;
}

export function Status({ status }) {
  const s = STATUS[status] || STATUS.none;
  return <span className={`pill ${s.tone}`}>{s.label}</span>;
}

export function Empty({ children }) {
  return <div className="empty">{children}</div>;
}

export function Stat({ label, value, tone }) {
  return (
    <div className={`stat ${tone || ''}`}>
      <span className="stat-v">{value}</span>
      <span className="stat-l">{label}</span>
    </div>
  );
}

export function Modal({ title, onClose, children }) {
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head"><h2>{title}</h2><button className="btn ghost sm" onClick={onClose} aria-label="Close">Close</button></div>
        {children}
      </div>
    </div>
  );
}
