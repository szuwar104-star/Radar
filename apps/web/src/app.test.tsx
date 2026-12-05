import { describe, expect, it, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { fromApiFilters, toApiFilters } from './lib/screener';
import { Num, ScoreBar } from './components/ui';
import { renderMarkdown } from './pages/Research';
import Screener from './pages/Screener';

afterEach(cleanup);

describe('screener filter conversion', () => {
  it('converts percent and $M inputs to API units and back', () => {
    const { filters, incomplete } = toApiFilters([
      { id: '1', field: 'revenueGrowthYoY', op: 'gt', a: '20', b: '' },
      { id: '2', field: 'marketCap', op: 'between', a: '500', b: '20000' },
      { id: '3', field: 'sector', op: 'in', a: 'Technology, Industrials', b: '' },
      { id: '4', field: 'netDebtToEbitda', op: 'lt', a: '', b: '' },
    ]);
    expect(filters).toEqual([
      { field: 'revenueGrowthYoY', op: 'gt', value: 0.2 },
      { field: 'marketCap', op: 'between', value: 5e8, value2: 2e10 },
      { field: 'sector', op: 'in', value: ['Technology', 'Industrials'] },
    ]);
    expect(incomplete).toEqual(['netDebtToEbitda']);
    const back = fromApiFilters(filters);
    expect(back[0]!.a).toBe('20');
    expect(back[1]!.b).toBe('20000');
  });
});

describe('Num', () => {
  it('renders missing values as a dash with the reason, never 0', () => {
    render(<Num value={null} unit="pct" reason="earnings ≤ 0" />);
    const el = screen.getByText('—');
    expect(el).toHaveAttribute('title', 'Niedostępne: earnings ≤ 0');
  });
  it('formats and signs percentages', () => {
    render(<Num value={0.234} unit="pct" signed />);
    expect(screen.getByText('+23,4%')).toHaveClass('text-pos');
  });
  it('ScoreBar shows dash for insufficient data', () => {
    render(<ScoreBar value={null} />);
    expect(screen.getByTitle('Za mało danych do oceny')).toBeInTheDocument();
  });
});

describe('Polish plural forms', () => {
  it('declines "spółka" correctly', async () => {
    const { plSpolki } = await import('./lib/labels');
    expect([1, 2, 4, 5, 12, 13, 22, 25, 101, 104].map(plSpolki)).toEqual(['spółka', 'spółki', 'spółki', 'spółek', 'spółek', 'spółek', 'spółki', 'spółek', 'spółek', 'spółki']);
  });
});

describe('report markdown rendering', () => {
  it('escapes HTML from model output and links citations', () => {
    const html = renderMarkdown('Revenue grew **fast** [S1, S2]. <img src=x onerror=alert(1)>');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
    expect(html).toContain('href="#src-S1"');
    expect(html).toContain('<strong>fast</strong>');
  });
});

describe('Screener page', () => {
  it('loads rows, sorts on header click and paginates', async () => {
    const calls: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith('/screens')) return new Response(JSON.stringify({ screens: [] }), { headers: { 'content-type': 'application/json' } });
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        calls.push(body);
        const page = (body.page as number) ?? 1;
        return new Response(
          JSON.stringify({
            rows: [{ company_id: page, currency: 'USD', symbol: `TST${page}`, name: 'Fixture Co', marketCap: 1e9, revenueGrowthYoY: null }],
            total: 120,
            page,
            pageSize: 50,
            columns: ['symbol', 'name', 'marketCap', 'revenueGrowthYoY'],
          }),
          { headers: { 'content-type': 'application/json' } },
        );
      }),
    );
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <Screener />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('TST1')).toBeInTheDocument();
    expect(screen.getByText('120 spółek')).toBeInTheDocument();
    expect(screen.getByText('Strona 1 z 3')).toBeInTheDocument();
    // missing value shows a dash
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByText('Wzrost przychodów r/r'));
    await waitFor(() => expect(calls.at(-1)!.sort).toEqual({ field: 'revenueGrowthYoY', dir: 'desc' }));
    fireEvent.click(screen.getByText(/Wzrost przychodów r\/r/));
    await waitFor(() => expect(calls.at(-1)!.sort).toEqual({ field: 'revenueGrowthYoY', dir: 'asc' }));

    fireEvent.click(screen.getByText('Dalej'));
    expect(await screen.findByText('TST2')).toBeInTheDocument();
    expect(calls.at(-1)!.page).toBe(2);

    // One click on "Najatrakcyjniejsze" applies the preset on top of the KUPUJ tab.
    fireEvent.click(screen.getByText('★ Najatrakcyjniejsze'));
    await waitFor(() => {
      const filters = calls.at(-1)!.filters as Array<{ field: string; op: string; value?: unknown }>;
      expect(filters).toContainEqual({ field: 'verdict', op: 'in', value: ['buy', 'strong_nv'] });
      expect(filters).toContainEqual({ field: 'roic', op: 'gt', value: 0.12 });
      expect(filters).toContainEqual({ field: 'peg', op: 'lt', value: 1.5 });
    });
    expect(calls.at(-1)!.sort).toEqual({ field: 'qualityScore', dir: 'desc' });
    vi.unstubAllGlobals();
  });
});
