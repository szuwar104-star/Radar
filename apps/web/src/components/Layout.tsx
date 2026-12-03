import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { cx } from './ui';

const NAV = [
  ['/', 'Przegląd rynku'],
  ['/screener', 'Skaner akcji'],
  ['/radar', 'Radar wzrostu'],
  ['/themes', 'Tematy'],
  ['/research', 'Analizy AI'],
  ['/watchlists', 'Obserwowane'],
  ['/portfolio', 'Portfel'],
  ['/alerts', 'Alerty'],
  ['/data-sources', 'Źródła danych'],
  ['/settings', 'Ustawienia'],
] as const;

function useOnline() {
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

export function toggleTheme() {
  const dark = document.documentElement.classList.toggle('dark');
  try {
    localStorage.setItem('er-theme', dark ? 'dark' : 'light');
  } catch {
    /* storage unavailable */
  }
}

function Search() {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const ref = useRef<HTMLInputElement>(null);
  const { data } = useQuery({
    queryKey: ['search', q],
    queryFn: () => api<{ results: Array<{ id: number; name: string; symbol: string; exchange: string | null; has_fundamentals: number }> }>(`/companies/search?q=${encodeURIComponent(q)}`),
    enabled: q.trim().length > 0,
    staleTime: 60_000,
  });
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === '/' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
        e.preventDefault();
        ref.current?.focus();
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  const go = (sym: string) => {
    setQ('');
    setOpen(false);
    nav(`/company/${encodeURIComponent(sym)}`);
  };
  return (
    <div className="relative w-full max-w-md">
      <input
        ref={ref}
        value={q}
        onChange={(e) => (setQ(e.target.value), setOpen(true))}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && data?.results[0]) go(data.results[0].symbol);
        }}
        placeholder="Szukaj tickera lub spółki  ( / )"
        aria-label="Szukaj spółek"
        className="h-7 w-full rounded border border-line-strong bg-panel-2 px-2 text-xs placeholder:text-faint focus:border-accent focus:outline-none"
      />
      {open && q && data && (
        <ul className="absolute z-30 mt-1 max-h-80 w-full overflow-auto rounded border border-line-strong bg-panel shadow-lg">
          {data.results.length === 0 && <li className="px-2 py-2 text-xs text-faint">Brak wyników wśród zaimportowanych spółek</li>}
          {data.results.map((r) => (
            <li key={`${r.symbol}-${r.exchange}`}>
              <button onMouseDown={() => go(r.symbol)} className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-xs hover:bg-panel-2">
                <span className="num w-14 shrink-0 font-semibold">{r.symbol}</span>
                <span className="truncate">{r.name}</span>
                <span className="ml-auto shrink-0 text-2xs text-faint">{r.exchange ?? ''}</span>
                {!r.has_fundamentals && <span className="shrink-0 text-2xs text-warn" title="Fundamenty jeszcze nie zaimportowane">brak danych</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Layout() {
  const online = useOnline();
  const [menu, setMenu] = useState(false);
  const { data: alerts } = useQuery({ queryKey: ['alerts'], queryFn: () => api<{ events: Array<{ read_at: string | null }> }>('/alerts'), refetchInterval: 300_000 });
  const unread = alerts?.events.filter((e) => !e.read_at).length ?? 0;

  return (
    <div className="flex h-full">
      <aside className={cx('fixed inset-y-0 left-0 z-40 w-52 shrink-0 border-r border-line bg-panel transition-transform md:static md:translate-x-0', menu ? 'translate-x-0' : '-translate-x-full')}>
        <div className="flex h-11 items-center gap-2 border-b border-line px-3">
          <svg width="18" height="18" viewBox="0 0 32 32" aria-hidden>
            <circle cx="16" cy="16" r="13" fill="none" stroke="var(--accent)" strokeWidth="2" />
            <circle cx="16" cy="16" r="7" fill="none" stroke="var(--accent)" strokeWidth="1.5" opacity=".6" />
            <path d="M16 16 L27 9" stroke="var(--accent)" strokeWidth="2" />
          </svg>
          <span className="text-[13px] font-semibold tracking-tight">EQUITY RADAR</span>
        </div>
        <nav className="flex flex-col gap-px p-2" aria-label="Menu główne">
          {NAV.map(([to, label]) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              onClick={() => setMenu(false)}
              className={({ isActive }) => cx('flex items-center justify-between rounded px-2 py-1.5 text-xs', isActive ? 'bg-panel-2 font-medium text-fg' : 'text-muted hover:bg-panel-2 hover:text-fg')}
            >
              {label}
              {to === '/alerts' && unread > 0 && <span className="num rounded-sm bg-accent px-1 text-2xs text-accent-fg">{unread}</span>}
            </NavLink>
          ))}
        </nav>
        <div className="absolute bottom-0 w-full border-t border-line p-3 text-2xs leading-snug text-faint">Narzędzie analityczne. To nie jest doradztwo inwestycyjne. Oceny opisują dane, nie przyszłe stopy zwrotu.</div>
      </aside>
      {menu && <div className="fixed inset-0 z-30 bg-black/40 md:hidden" onClick={() => setMenu(false)} />}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-11 shrink-0 items-center gap-3 border-b border-line bg-panel px-3">
          <button className="md:hidden" onClick={() => setMenu(true)} aria-label="Otwórz menu">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          </button>
          <Search />
          <div className="ml-auto flex items-center gap-3">
            <span className={cx('flex items-center gap-1.5 text-2xs', online ? 'text-faint' : 'text-warn')} role="status">
              <span className={cx('h-1.5 w-1.5 rounded-full', online ? 'bg-pos' : 'bg-warn')} />
              {online ? 'Online' : 'Offline — dane mogą być nieaktualne'}
            </span>
            <button onClick={toggleTheme} className="text-muted hover:text-fg" aria-label="Przełącz motyw kolorów" title="Przełącz motyw">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9z" />
              </svg>
            </button>
          </div>
        </header>
        <main className="scroll-thin min-h-0 flex-1 overflow-auto p-3 md:p-4">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
