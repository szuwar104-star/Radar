import { lazy, StrictMode, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import './index.css';
import { api, ApiError } from './lib/api';
import { Layout } from './components/Layout';
import { Loading } from './components/ui';
import { Login, NotFound } from './pages/Misc';

const Overview = lazy(() => import('./pages/Overview'));
const Screener = lazy(() => import('./pages/Screener'));
const GrowthRadar = lazy(() => import('./pages/GrowthRadar'));
const Company = lazy(() => import('./pages/Company'));
const Watchlists = lazy(() => import('./pages/Watchlists'));
const Portfolio = lazy(() => import('./pages/Portfolio'));
const Alerts = lazy(() => import('./pages/Alerts'));
const DataSources = lazy(() => import('./pages/DataSources'));
const ThemesList = lazy(() => import('./pages/Themes').then((m) => ({ default: m.ThemesList })));
const ThemeDetail = lazy(() => import('./pages/Themes').then((m) => ({ default: m.ThemeDetail })));
const ResearchList = lazy(() => import('./pages/Research').then((m) => ({ default: m.ResearchList })));
const ReportView = lazy(() => import('./pages/Research').then((m) => ({ default: m.ReportView })));
const Settings = lazy(() => import('./pages/Misc').then((m) => ({ default: m.Settings })));
const Compare = lazy(() => import('./pages/Misc').then((m) => ({ default: m.Compare })));

const qc = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      refetchOnWindowFocus: false,
      retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2,
    },
  },
});

function App() {
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<{ owner: string }>('/auth/me'), retry: false });
  const [, force] = useState(0);
  useEffect(() => {
    const h = () => qc.invalidateQueries({ queryKey: ['me'] });
    window.addEventListener('er:unauthorized', h);
    return () => window.removeEventListener('er:unauthorized', h);
  }, []);

  if (me.isLoading) return <Loading label="Uruchamianie" />;
  if (me.error || !me.data)
    return (
      <Login
        onDone={() => {
          qc.clear();
          void me.refetch().then(() => force((x) => x + 1));
        }}
      />
    );

  return (
    <BrowserRouter>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Overview />} />
            <Route path="screener" element={<Screener />} />
            <Route path="radar" element={<GrowthRadar />} />
            <Route path="themes" element={<ThemesList />} />
            <Route path="themes/:slug" element={<ThemeDetail />} />
            <Route path="research" element={<ResearchList />} />
            <Route path="research/:id" element={<ReportView />} />
            <Route path="company/:symbol" element={<Company />} />
            <Route path="compare" element={<Compare />} />
            <Route path="watchlists" element={<Watchlists />} />
            <Route path="portfolio" element={<Portfolio />} />
            <Route path="alerts" element={<Alerts />} />
            <Route path="data-sources" element={<DataSources />} />
            <Route path="settings" element={<Settings />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}
