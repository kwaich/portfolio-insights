// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { CorrelationMatrixData, RiskRow } from '../../lib/attribution/risk';
import { CorrelationMatrix } from './correlation-matrix';

function makeRiskRow(key: string, label: string, riskSharePct: number | null): RiskRow {
  return {
    key,
    label,
    kind: 'asset',
    currency: 'USD',
    averageWeightPct: 10,
    volContributionPp: riskSharePct == null ? null : riskSharePct * 0.1,
    riskSharePct,
    standaloneVolPct: 15,
    riskMinusWeightPp: null,
  };
}

describe('CorrelationMatrix', () => {
  it('renders symmetric heatmap table with diagonal 1.00, signed correlations, and – for null (zero-variance) pairs', () => {
    const matrix: CorrelationMatrixData = {
      keys: ['eq', 'bond', 'cash'],
      labels: ['Equities', 'Bonds', 'Cash'],
      values: [
        [1, -0.42, null],
        [-0.42, 1, null],
        [null, null, null],
      ],
    };
    const riskRows = [makeRiskRow('eq', 'Equities', 85), makeRiskRow('bond', 'Bonds', -15), makeRiskRow('cash', 'Cash', 0)];

    render(<CorrelationMatrix matrix={matrix} riskRows={riskRows} />);

    const table = screen.getByRole('table');
    const headers = within(table).getAllByRole('columnheader');
    expect(headers.map((h) => h.textContent)).toEqual(['', 'Equities', 'Bonds', 'Cash']);
    for (const th of headers.slice(1)) {
      expect(th).not.toHaveClass('max-w-24');
      expect(th.style.maxWidth).toBe('6rem');
    }

    const rows = within(table).getAllByRole('row');
    // Header + 3 data rows
    expect(rows).toHaveLength(4);

    // First row (Equities): 1.00, −0.42, –
    const eqCells = within(rows[1]).getAllByRole('cell');
    expect(within(eqCells[0]).getByRole('button')).toHaveTextContent('1.00');
    expect(within(eqCells[1]).getByRole('button')).toHaveTextContent('−0.42');
    expect(eqCells[2].textContent).toBe('–');

    // Second row (Bonds): −0.42, 1.00, –
    const bondCells = within(rows[2]).getAllByRole('cell');
    expect(within(bondCells[0]).getByRole('button')).toHaveTextContent('−0.42');
    expect(within(bondCells[1]).getByRole('button')).toHaveTextContent('1.00');
    expect(bondCells[2].textContent).toBe('–');

    // Third row (Cash): –, –, –
    const cashCells = within(rows[3]).getAllByRole('cell');
    expect(cashCells.map((c) => c.textContent)).toEqual(['–', '–', '–']);

    // Legend present
    expect(screen.getByText('−1.0 hedge · 0.0 uncorrelated · +1.0 moves together')).toBeInTheDocument();
  });

  it('caps matrix to top 12 items by |riskSharePct| and displays a note when truncated', () => {
    const count = 15;
    const keys = Array.from({ length: count }, (_, i) => `k${i}`);
    const labels = Array.from({ length: count }, (_, i) => `Asset ${String(i + 1).padStart(2, '0')}`);
    const values = Array.from({ length: count }, (_, i) =>
      Array.from({ length: count }, (_, j) => {
        if (i === 0 && j === 0) return null; // zero-variance item with high fake risk share should sort after active items
        if (i === j) return 1;
        if (i === 0 || j === 0) return null;
        return 0.5;
      }),
    );
    const riskRows: RiskRow[] = keys.map((key, i) => makeRiskRow(key, labels[i], i === 0 ? 99 : i === 1 ? -40 : i * 2));

    render(<CorrelationMatrix matrix={{ keys, labels, values }} riskRows={riskRows} />);

    expect(screen.getByText('Showing top 12 of 15 items by risk share.')).toBeInTheDocument();

    const table = screen.getByRole('table');
    const colHeaders = within(table).getAllByRole('columnheader');
    // 1 corner header + 12 item headers
    expect(colHeaders).toHaveLength(13);

    const renderedLabels = colHeaders.slice(1).map((h) => h.textContent);
    // Asset 02 (|-40| = 40) should be first; Asset 01 (null diagonal) should be excluded
    expect(renderedLabels[0]).toBe('Asset 02');
    expect(renderedLabels).not.toContain('Asset 01');
  });

  it('exposes accessible tooltip text with both labels and correlation value', () => {
    const matrix: CorrelationMatrixData = {
      keys: ['a', 'b'],
      labels: ['Alpha', 'Beta'],
      values: [
        [1, -0.35],
        [-0.35, 1],
      ],
    };
    const riskRows = [makeRiskRow('a', 'Alpha', 60), makeRiskRow('b', 'Beta', 40)];

    render(<CorrelationMatrix matrix={matrix} riskRows={riskRows} />);

    const tooltips = screen.getAllByRole('tooltip').map((t) => t.textContent);
    expect(tooltips).toContain('Alpha vs Alpha: 1.00');
    expect(tooltips).toContain('Alpha vs Beta: −0.35');
    expect(tooltips).toContain('Beta vs Alpha: −0.35');
    expect(tooltips).toContain('Beta vs Beta: 1.00');

    // Every populated cell button is keyboard focusable and has an accessible label
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(4);
    for (const btn of buttons) {
      expect(btn).toHaveAttribute('type', 'button');
      expect(btn).toHaveAttribute('aria-label');
    }
    expect(screen.getByRole('button', { name: 'Alpha vs Beta: −0.35' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Beta vs Alpha: −0.35' })).toBeInTheDocument();
  });

  it('never uses color-mix() in inline styles (sandbox browser floor) and uses opacity overlays for off-diagonal cells', () => {
    const matrix: CorrelationMatrixData = {
      keys: ['a', 'b', 'c'],
      labels: ['Alpha', 'Beta', 'Gamma'],
      values: [
        [1, 0.8, -0.6],
        [0.8, 1, -0],
        [-0.6, -0, 1],
      ],
    };
    const riskRows = [makeRiskRow('a', 'Alpha', 50), makeRiskRow('b', 'Beta', 30), makeRiskRow('c', 'Gamma', 20)];

    const { container } = render(<CorrelationMatrix matrix={matrix} riskRows={riskRows} />);

    const styledElements = container.querySelectorAll('[style]');
    expect(styledElements.length).toBeGreaterThan(0);
    for (const el of styledElements) {
      expect(el.getAttribute('style') ?? '').not.toMatch(/color-mix/i);
    }

    // Positive off-diagonal uses bg-destructive, negative uses bg-success
    const posOverlay = container.querySelector('td span.bg-destructive[aria-hidden="true"]');
    const negOverlay = container.querySelector('td span.bg-success[aria-hidden="true"]');
    expect(posOverlay).not.toBeNull();
    expect(negOverlay).not.toBeNull();
    expect(Number((posOverlay as HTMLElement).style.opacity)).toBeCloseTo(0.8 * 0.45, 5);
    expect(Number((negOverlay as HTMLElement).style.opacity)).toBeCloseTo(0.6 * 0.45, 5);

    // -0 clamps to 0.00 (no minus sign)
    expect(screen.getAllByRole('tooltip').map((t) => t.textContent)).toContain('Beta vs Gamma: 0.00');
  });

  it('renders an empty message when the matrix has no items', () => {
    render(<CorrelationMatrix matrix={{ keys: [], labels: [], values: [] }} riskRows={[]} />);
    expect(screen.getByText('No correlation data to display.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});
