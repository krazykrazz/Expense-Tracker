/**
 * EquityChart Component
 * 
 * SVG line chart showing equity buildup over time for mortgages.
 * Displays current equity amount and percentage.
 * 
 * Requirements: 4.2, 4.3, 8.3
 */

import { useState, useEffect } from 'react';
import './EquityChart.css';
import { formatCurrency } from '../../utils/formatters';
import { getEquityHistory } from '../../services/loanApi';
import { createLogger } from '../../utils/logger';

const logger = createLogger('EquityChart');

const EquityChart = ({ loanId, estimatedPropertyValue, currentBalance }) => {
  const [equityHistory, setEquityHistory] = useState([]);
  const [currentEquity, setCurrentEquity] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    const fetchEquityHistory = async () => {
      if (!loanId || !estimatedPropertyValue) {
        setEquityHistory([]);
        setCurrentEquity(null);
        return;
      }
      
      setLoading(true);
      setError(null);
      
      try {
        const data = await getEquityHistory(loanId);
        setEquityHistory(data?.history || []);
        setCurrentEquity(data?.currentEquity ?? null);
      } catch (err) {
        logger.error('Error fetching equity history:', err);
        setError('Failed to load equity history');
      } finally {
        setLoading(false);
      }

    };

    fetchEquityHistory();
  }, [loanId, estimatedPropertyValue, currentBalance]);

  // Don't render if no property value
  if (!estimatedPropertyValue) {
    return (
      <div className="equity-chart-section">
        <h4>Equity Tracking</h4>
        <div className="equity-no-data">
          <p>Add an estimated property value to track your equity.</p>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="equity-chart-section">
        <h4>Equity Tracking</h4>
        <div className="equity-chart-loading">Loading equity history...</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="equity-chart-section">
        <h4>Equity Tracking</h4>
        <div className="equity-chart-error">{error}</div>
      </div>
    );
  }

  const currentEquityAmount = Number(currentEquity?.equityAmount);
  const currentEquityPercentage = Number(currentEquity?.equityPercentage);
  if (
    currentEquity?.equityAmount == null ||
    currentEquity?.equityPercentage == null ||
    !Number.isFinite(currentEquityAmount) ||
    !Number.isFinite(currentEquityPercentage)
  ) {
    return (
      <div className="equity-chart-section">
        <h4>Equity Tracking</h4>
        <div className="equity-no-data">
          <p>Current balance is unavailable, so equity cannot be calculated.</p>
        </div>
      </div>
    );
  }

  // Chart dimensions
  const chartWidth = 600;
  const chartHeight = 250;
  const padding = { top: 30, right: 60, bottom: 50, left: 80 };
  const graphWidth = chartWidth - padding.left - padding.right;
  const graphHeight = chartHeight - padding.top - padding.bottom;

  // Prepare chart data
  const hasUnavailableHistory = equityHistory.some(entry =>
    entry.equityAmount == null ||
    entry.equityPercentage == null ||
    !Number.isFinite(Number(entry.equityAmount)) ||
    !Number.isFinite(Number(entry.equityPercentage))
  );
  const chartData = equityHistory.map(entry => ({
    ...entry,
    equity: {
      equityAmount: Number(entry.equityAmount),
      equityPercentage: Number(entry.equityPercentage)
    }
  }));
  const equityPercentageForBar = Math.max(0, Math.min(100, currentEquityPercentage));

  // Calculate scales: fit the axis to the data so month-to-month equity growth is visible
  const equityValues = chartData.length > 0
    ? [...chartData.map(d => d.equity.equityAmount), currentEquity.equityAmount]
    : [currentEquity.equityAmount];
  const dataMax = Math.max(...equityValues);
  const dataMin = Math.min(...equityValues);
  const axisPad = Math.max((dataMax - dataMin) * 0.25, Math.abs(dataMax) * 0.02, 1);
  const maxEquity = dataMax + axisPad;
  const minEquity = dataMin < 0 ? dataMin - axisPad : Math.max(0, dataMin - axisPad);
  const equityRange = maxEquity - minEquity || 1;

  // Generate path for equity line
  const generatePath = () => {
    if (chartData.length === 0) return '';
    
    return chartData.map((point, index) => {
      const x = padding.left + (index / (chartData.length - 1 || 1)) * graphWidth;
      const y = padding.top + graphHeight - ((point.equity.equityAmount - minEquity) / equityRange) * graphHeight;
      return `${index === 0 ? 'M' : 'L'} ${x} ${y}`;
    }).join(' ');
  };

  // Generate area path (for gradient fill)
  const generateAreaPath = () => {
    if (chartData.length === 0) return '';
    
    const linePath = generatePath();
    const lastX = padding.left + graphWidth;
    const firstX = padding.left;
    const bottomY = padding.top + graphHeight;
    
    return `${linePath} L ${lastX} ${bottomY} L ${firstX} ${bottomY} Z`;
  };

  return (
    <div className="equity-chart-section">
      <div className="equity-chart-header">
        <h4>Equity Tracking</h4>
        <div className="equity-current-summary">
          <div className="equity-stat">
            <span className="equity-stat-label">Current Equity</span>
            <span className="equity-stat-value positive">
            {formatCurrency(currentEquityAmount)}
            </span>
          </div>
          <div className="equity-stat">
            <span className="equity-stat-label">Equity %</span>
            <span className="equity-stat-value">
              {currentEquityPercentage.toFixed(1)}%
            </span>
          </div>
          <div className="equity-stat">
            <span className="equity-stat-label">Property Value</span>
            <span className="equity-stat-value">
              {formatCurrency(estimatedPropertyValue)}
            </span>
          </div>
        </div>
      </div>

      {/* Equity Progress Bar */}
      <div className="equity-progress-section">
        <div className="equity-progress-labels">
          <span>Mortgage: {currentBalance == null ? '—' : formatCurrency(currentBalance)}</span>
          <span>Equity: {formatCurrency(currentEquityAmount)}</span>
        </div>
        <div className="equity-progress-bar">
          <div 
            className="equity-progress-mortgage"
            style={{ width: `${100 - equityPercentageForBar}%` }}
          />
          <div 
            className="equity-progress-equity"
            style={{ width: `${equityPercentageForBar}%` }}
          />
        </div>
      </div>

      {/* Equity History Chart */}
      {hasUnavailableHistory ? (
        <div className="equity-chart-no-data">
          <p>Some equity history is unavailable, so the chart cannot be shown.</p>
        </div>
      ) : chartData.length > 1 ? (
        <div className="equity-chart-container">
          <div className="equity-chart-title">Equity Buildup Over Time</div>
          <svg 
            width="100%" 
            height={chartHeight} 
            viewBox={`0 0 ${chartWidth} ${chartHeight}`}
            preserveAspectRatio="xMidYMid meet"
            className="equity-chart-svg"
          >
            {/* Gradient definition */}
            <defs>
              <linearGradient id="equityGradient" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="var(--color-positive)" stopOpacity="0.4" />
                <stop offset="100%" stopColor="var(--color-positive)" stopOpacity="0.05" />
              </linearGradient>
            </defs>

            {/* Grid lines */}
            {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
              const y = padding.top + graphHeight * (1 - ratio);
              const value = minEquity + equityRange * ratio;
              return (
                <g key={`grid-${ratio}`}>
                  <line
                    x1={padding.left}
                    y1={y}
                    x2={chartWidth - padding.right}
                    y2={y}
                    stroke="var(--border-muted)"
                    strokeWidth="1"
                    strokeDasharray="4,4"
                  />
                  <text
                    x={padding.left - 10}
                    y={y + 4}
                    textAnchor="end"
                    fontSize="11"
                    fill="var(--text-tertiary)"
                  >
                    {formatCurrency(value)}
                  </text>
                </g>
              );
            })}

            {/* Area fill */}
            <path
              d={generateAreaPath()}
              fill="url(#equityGradient)"
            />

            {/* Line */}
            <path
              d={generatePath()}
              fill="none"
              stroke="var(--color-positive)"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {/* Data points */}
            {chartData.map((point, index) => {
              const x = padding.left + (index / (chartData.length - 1 || 1)) * graphWidth;
              const y = padding.top + graphHeight - ((point.equity.equityAmount - minEquity) / equityRange) * graphHeight;
              return (
                <circle
                  key={`point-${index}`}
                  cx={x}
                  cy={y}
                  r="5"
                  fill="var(--color-positive)"
                  stroke="white"
                  strokeWidth="2"
                  style={{ cursor: 'pointer' }}
                >
                  <title>
                    {point.year}/{point.month}: {formatCurrency(point.equity.equityAmount)} ({point.equity.equityPercentage.toFixed(1)}%)
                  </title>
                </circle>
              );
            })}

            {/* X-axis labels */}
            {chartData.map((point, index) => {
              if (chartData.length <= 6 || index % Math.ceil(chartData.length / 6) === 0) {
                const x = padding.left + (index / (chartData.length - 1 || 1)) * graphWidth;
                return (
                  <text
                    key={`label-${index}`}
                    x={x}
                    y={chartHeight - padding.bottom + 20}
                    textAnchor="middle"
                    fontSize="11"
                    fill="var(--text-tertiary)"
                  >
                    {new Date(point.year, point.month - 1).toLocaleDateString('en-US', { 
                      month: 'short', 
                      year: '2-digit' 
                    })}
                  </text>
                );
              }
              return null;
            })}
          </svg>
        </div>
      ) : (
        <div className="equity-chart-no-history">
          <p>Add balance entries to see your equity buildup over time.</p>
        </div>
      )}
    </div>
  );
};

export default EquityChart;
