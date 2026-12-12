import { CHANGELOG_SECTIONS } from '../../utils/changelog';
import './ReleaseNotesEntry.css';

/**
 * One release's notes, grouped by section (Added, Changed, Fixed, Security, Removed); empty sections are skipped.
 * Shared by System → Updates and the upgrade modal so both show every section the release scripts can write.
 * @param {{ version: string, date: string }} entry - a changelog.json entry
 * @param {React.ReactNode} [badge] - shown after the version (e.g. "Current Version")
 */
function ReleaseNotesEntry({ entry, badge = null }) {
  return (
    <div className="changelog-entry">
      <div className="changelog-version">
        {`v${entry.version}`}
        {badge}
      </div>
      <div className="changelog-date">{entry.date}</div>
      {CHANGELOG_SECTIONS.filter(({ key }) => entry[key]?.length > 0).map(({ key, label }) => (
        <section key={key} aria-label={label}>
          <h4 className={`changelog-category ${key}`}>{label}</h4>
          <ul className="changelog-items">
            {entry[key].map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export default ReleaseNotesEntry;
