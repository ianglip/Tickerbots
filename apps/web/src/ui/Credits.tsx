/**
 * Options, Credits: what the game is built with that others made, and each licence's name. A plain
 * list (credits.ts), with a link to the full notices, which are a file of the site (licences.txt).
 */
import { useId, useState } from 'react';
import { CODE, type Credit, FONTS, NOTICES, ORGAN } from './credits.ts';
import { Explain } from './Explain.tsx';

function Rows({ label, list }: { label: string; list: Credit[] }) {
  return (
    <>
      <h4 className="credits-head">{label}</h4>
      <ul className="credits-list">
        {list.map((c) => (
          <li key={c.name} className="credits-row">
            <span className="credits-text">
              <span className="credits-name">{c.name}</span>
              <span className="credits-note">
                {c.use}. By {c.by}
                {c.by.endsWith('.') ? '' : '.'}
              </span>
            </span>
            <span className="credits-licence">{c.licence}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

function CreditsList({ id }: { id: string }) {
  return (
    <div className="credits" id={id}>
      <Rows label="Fonts" list={FONTS} />
      <Rows label="Code" list={CODE} />
      <h4 className="credits-head">Music</h4>
      <ul className="credits-list">
        <li className="credits-row">
          <span className="credits-text">
            <span className="credits-name">{ORGAN.name}</span>
            <span className="credits-note">
              The organ in the music, from {ORGAN.from}. The rest of the music is made by the game as it
              plays.
            </span>
          </span>
          <span className="credits-licence">{ORGAN.licence}</span>
        </li>
      </ul>
      <h4 className="credits-head">Narrator</h4>
      <p className="credits-line">An AI-generated voice, made with Inworld’s text-to-speech.</p>
      <h4 className="credits-head">Markets</h4>
      <p className="credits-line">
        <Explain>Practice markets are made up, and the game never places a real order.</Explain>
      </p>
      <p className="credits-line">
        <a className="credits-link" href={NOTICES} target="_blank" rel="noreferrer">
          Read the full licence notices
        </a>
      </p>
    </div>
  );
}

/** The Credits group of the options menu: one row, which opens the list under it. */
export function Credits() {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <section className="opt-group">
      <h3>Credits</h3>
      <div className="opt-rows">
        <div className="opt-row">
          <span className="opt-text">
            <span className="opt-label">Built with</span>
            <span className="opt-hint">
              The fonts, code, music and voice that others made, and their licences.
            </span>
          </span>
          <span className="opt-control">
            <button
              type="button"
              className="btn"
              aria-expanded={open}
              aria-controls={open ? id : undefined}
              onClick={() => setOpen(!open)}
            >
              {open ? 'Hide credits' : 'Show credits'}
            </button>
          </span>
        </div>
        {open && <CreditsList id={id} />}
      </div>
    </section>
  );
}
