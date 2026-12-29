import { useInfiniteQuery, useMutation } from '@tanstack/react-query';
import { get, type AuditEntry } from '../api';
import { useText } from '../i18n';

export function AuditPage() {
  const { t, date } = useText();
  const log = useInfiniteQuery({
    queryKey: ['audit'], initialPageParam: 0,
    queryFn: ({ pageParam }) => get<AuditEntry[]>(`/audit${pageParam ? `?before=${pageParam}` : ''}`),
    getNextPageParam: (page) => (page.length === 100 ? page.at(-1)!._id : undefined),
  });
  const check = useMutation({ mutationFn: () => get<{ ok: boolean; entries: number; brokenAt?: number }>('/audit/verify') });
  return (
    <section className="card">
      <div className="row between">
        <h1>{t('auditLog')}</h1>
        <span className="row">
          {check.data && (check.data.ok ? <span className="ok">{t('chainOk', { count: check.data.entries })}</span> : <span className="error">{t('chainBroken', { n: check.data.brokenAt })}</span>)}
          <button type="button" onClick={() => check.mutate()}>{t('verify')}</button>
        </span>
      </div>
      <table>
        <thead><tr><th>#</th><th>{t('time')}</th><th>{t('who')}</th><th>{t('what')}</th><th>{t('change')}</th><th>{t('details')}</th></tr></thead>
        <tbody>
          {log.data?.pages.flat().map((e) => (
            <tr key={e._id}>
              <td className="num">{e._id}</td><td className="nowrap">{date(e.at)}</td><td>{e.actorName}</td><td>{e.action}</td>
              <td>{e.to && `${e.from ? `${e.from} → ` : ''}${e.to}`}</td>
              <td><code title={`sha256 ${e.hash}`}>{e.entityId}{e.data && Object.keys(e.data).length ? ` ${JSON.stringify(e.data)}` : ''}</code></td>
            </tr>
          ))}
        </tbody>
      </table>
      {log.hasNextPage && <button type="button" onClick={() => void log.fetchNextPage()}>{t('older')}</button>}
    </section>
  );
}
