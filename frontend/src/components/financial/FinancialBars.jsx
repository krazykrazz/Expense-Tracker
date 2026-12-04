import React from 'react';
import { formatShares } from '../../utils/financialOverview';
import './FinancialBars.css';

/**
 * A stacked bar of what a total is made of, with a text legend (part and share) so colour is never the only cue.
 * @param {{segments: Array<{key: string, label: string, fraction: number}>, label: string, palette: string,
 *   legend?: boolean}} props palette: 'assets' or 'liabilities' (CSS picks the colours by position)
 */
export const CompositionBar = ({ segments, label, palette, legend = true }) => {
  if (!segments || segments.length === 0) return null;
  // Shares that add up to 100% (rounding each on its own can show 99%)
  const shares = formatShares(segments.map(s => s.fraction));
  const description = segments.map((s, i) => `${s.label} ${shares[i]}`).join(', ');
  return (
    <div className={`fo-composition fo-palette-${palette}`} data-testid={`composition-${palette}`}>
      <div className="fo-composition-bar" role="img" aria-label={`${label}: ${description}`}>
        {segments.map((s, i) => (
          <span key={s.key} className={`fo-seg fo-seg-${i}`} style={{ width: `${s.fraction * 100}%` }} />
        ))}
      </div>
      {legend && (
        <div className="fo-composition-legend" aria-hidden="true">
          {segments.map((s, i) => (
            <span key={s.key} className="fo-legend-item">
              <i className={`fo-swatch fo-seg-${i}`} />{s.label} {shares[i]}
            </span>
          ))}
        </div>
      )}
    </div>
  );
};

/**
 * A small meter (card utilization, mortgage equity). The fill caps at 100%; the label says the real figure.
 * @param {{fraction: number, label: string, tone?: 'good'|'warn'|'high'|'neutral'}} props
 */
export const MeterBar = ({ fraction, label, tone = 'neutral' }) => (
  <span className={`fo-meter fo-meter-${tone}`} role="img" aria-label={label} title={label} data-testid="fo-meter">
    <span className="fo-meter-fill" style={{ width: `${Math.max(0, Math.min(1, fraction)) * 100}%` }} />
  </span>
);

/** Card utilization tone: under 30% good, under 70% warn, else high. */
export const utilizationTone = (fraction) => (fraction < 0.3 ? 'good' : fraction < 0.7 ? 'warn' : 'high');
