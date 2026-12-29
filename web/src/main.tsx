import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import { ApiError } from './api';
import './i18n';
import './styles.css';

const client: QueryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status < 500) } },
  // Covers the moments when the live connection is down.
  mutationCache: new MutationCache({ onSettled: () => client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'part' }) }),
});

createRoot(document.getElementById('root')!).render(
  <StrictMode><QueryClientProvider client={client}><BrowserRouter><App /></BrowserRouter></QueryClientProvider></StrictMode>,
);
