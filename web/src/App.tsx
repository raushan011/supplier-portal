import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Suspense, lazy, useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { get, post, session, type Me } from './api';
import { Action } from './components/ui';
import i18n, { useText } from './i18n';
import { useLiveUpdates } from './live';
import { AuditPage } from './pages/AuditPage';
import { Login } from './pages/Login';
import { RfqList } from './pages/RfqList';
import { SupplierHome } from './pages/SupplierHome';
import { SuppliersPage } from './pages/SuppliersPage';

const RfqPage = lazy(() => import('./pages/RfqPage'));
const SupplierRfqPage = lazy(() => import('./pages/SupplierRfqPage'));

export function App() {
  const [me, setMe] = useState<Me | null>(session.get()?.user ?? null);
  const client = useQueryClient();
  useLiveUpdates(me ? session.get()?.token : undefined);
  if (!me) return <Login onSignIn={(s) => { session.set(s); setMe(s.user); }} />;
  const signOut = () => { session.set(null); client.clear(); setMe(null); };
  return (
    <>
      <Header me={me} onSignOut={signOut} />
      <main>
        <Suspense fallback={<p className="muted">…</p>}>
          {me.role === 'supplier' ? (
            <Routes>
              <Route path="/" element={<SupplierHome />} />
              <Route path="/rfqs/:id" element={<SupplierRfqPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          ) : (
            <Routes>
              <Route path="/" element={<RfqList me={me} />} />
              <Route path="/rfqs/:id" element={<RfqPage me={me} />} />
              <Route path="/suppliers" element={<SuppliersPage me={me} />} />
              {me.role === 'manager' && <Route path="/audit" element={<AuditPage />} />}
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          )}
        </Suspense>
      </main>
    </>
  );
}

function Header({ me, onSignOut }: { me: Me; onSignOut: () => void }) {
  const { t, language } = useText();
  return (
    <header>
      <strong>{t('app')}</strong>
      <nav>
        <NavLink to="/" end>{t(me.role === 'supplier' ? 'invitations' : 'rfqs')}</NavLink>
        {me.role !== 'supplier' && <NavLink to="/suppliers">{t('suppliers')}</NavLink>}
        {me.role === 'manager' && <NavLink to="/audit">{t('auditLog')}</NavLink>}
      </nav>
      <ClockControl staff={me.role !== 'supplier'} />
      <select aria-label="Language" value={language} onChange={(e) => void i18n.changeLanguage(e.target.value)}>
        <option value="en">English</option><option value="ja">日本語</option>
      </select>
      <span>{me.name}</span>
      <button type="button" onClick={onSignOut}>{t('signOut')}</button>
    </header>
  );
}

function ClockControl({ staff }: { staff: boolean }) {
  const { t, date } = useText();
  const { data, dataUpdatedAt } = useQuery({ queryKey: ['clock'], queryFn: () => get<{ now: string; canMove: boolean }>('/clock') });
  const [, tick] = useState(0);
  useEffect(() => { const id = setInterval(() => tick((n) => n + 1), 15_000); return () => clearInterval(id); }, []);
  if (!data) return null;
  const now = new Date(new Date(data.now).getTime() + Date.now() - dataUpdatedAt);
  return (
    <span className="clock">
      <span title={t('simulatedTime')}>🕒 {date(now)}</span>
      {staff && data.canMove && [[1, '+1 h'], [24, '+1 d'], [168, '+7 d']].map(([hours, label]) => (
        <Action key={hours} run={() => post('/clock/advance', { hours })}><span title={t('move')}>{label}</span></Action>
      ))}
    </span>
  );
}
