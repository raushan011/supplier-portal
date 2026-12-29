import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { get, type Notification, type Rfq } from '../api';
import { Badge } from '../components/ui';
import { useText } from '../i18n';

export function SupplierHome() {
  const { t, date } = useText();
  const { data: rfqs = [], isSuccess } = useQuery({ queryKey: ['rfqs'], queryFn: () => get<Rfq[]>('/rfqs') });
  const { data: notes = [] } = useQuery({ queryKey: ['notifications'], queryFn: () => get<Notification[]>('/notifications') });
  return (
    <>
      <section className="card">
        <h1>{t('invitations')}</h1>
        {isSuccess && !rfqs.length && <p className="muted">{t('noInvitations')}</p>}
        {rfqs.length > 0 && (
          <table>
            <thead><tr>{['number', 'title', 'part', 'status', 'deadline', 'yourVersions'].map((k) => <th key={k}>{t(k)}</th>)}</tr></thead>
            <tbody>
              {rfqs.map((r) => (
                <tr key={r._id}>
                  <td><Link to={`/rfqs/${r._id}`}>{r.number}</Link></td><td>{r.title}</td><td>{r.lines.map((l) => l.partNumber).join(', ')}</td>
                  <td><Badge value={r.status} /></td><td>{r.deadline && date(r.deadline)}</td><td className="num">{r.latestVersion}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {notes.length > 0 && (
        <section className="card">
          <h2>{t('notifications')}</h2>
          <ul>{notes.slice(0, 10).map((n) => <li key={n._id}>{date(n.createdAt)} · <Link to={`/rfqs/${n.rfqId}`}>{rfqs.find((r) => r._id === n.rfqId)?.number}</Link> · {t(`kinds.${n.kind}`)}</li>)}</ul>
        </section>
      )}
    </>
  );
}
