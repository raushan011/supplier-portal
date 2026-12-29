import { useMutation, useQuery } from '@tanstack/react-query';
import { Suspense, lazy, useCallback, useMemo, useState } from 'react';
import { get, post, type Comment, type Part, type Pin, type Supplier } from '../api';
import { useText } from '../i18n';
import type { PlacedPin } from '../viewer/PartViewer';

// three.js loads after the page, so on a slow line the quotes and comments are usable first.
const PartViewer = lazy(() => import('../viewer/PartViewer'));

/** The 3D part beside its comments. Staff choose a supplier; a supplier only has its own thread. */
export function PartDiscussion({ rfqId, partId, suppliers }: { rfqId: string; partId: string; suppliers?: Supplier[] }) {
  const { t, date, error } = useText();
  const [chosen, setChosen] = useState<string>();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Pin | null>(null);
  const [text, setText] = useState('');
  const supplier = suppliers?.find((s) => s._id === chosen) ?? suppliers?.[0];
  const ready = !suppliers || Boolean(supplier);

  const { data: part } = useQuery({ queryKey: ['part', partId], queryFn: () => get<Part>(`/parts/${partId}`), staleTime: Infinity });
  const { data: comments = [] } = useQuery({
    queryKey: ['comments', rfqId, supplier?._id], enabled: ready,
    queryFn: () => get<Comment[]>(`/rfqs/${rfqId}/comments${supplier ? `?supplierId=${supplier._id}` : ''}`),
  });
  const send = useMutation({
    mutationFn: () => post<Comment>(`/rfqs/${rfqId}/comments`, { text, pin: draft ?? undefined, supplierId: supplier?._id }),
    onSuccess: () => { setText(''); setDraft(null); },
  });

  // Stable references: the viewer is memoised and renders again only when the pins themselves change.
  const pins = useMemo<PlacedPin[]>(() => comments.flatMap((c, i) => (c.pin ? [{ id: c._id, label: String(i + 1), pin: c.pin }] : [])), [comments]);
  const onPick = useCallback((pin: Pin) => { setDraft(pin); setSelectedId(null); }, []);
  const switchTo = (id: string) => { setChosen(id); setDraft(null); setSelectedId(null); };

  return (
    <section className="card">
      <h2>{t('model')}{part && <span className="muted"> {part.partNumber} · {part.name} · rev {part.modelRevision}</span>}</h2>
      <div className="discussion">
        <Suspense fallback={<div className="viewer muted">{t('loading')}…</div>}>
          {part && <PartViewer partId={part._id} revision={part.modelRevision} pins={pins} draft={draft} selectedId={selectedId} onPick={onPick} onSelect={setSelectedId} />}
        </Suspense>
        <aside>
          <h3>{t('comments')}</h3>
          {suppliers && (
            <label>{t('thread')}
              <select value={supplier?._id} onChange={(e) => switchTo(e.target.value)}>{suppliers.map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}</select>
            </label>
          )}
          <p className="muted">{supplier ? t('visibleTo', { name: supplier.name }) : t('visibleToYou')}</p>
          <ol className="comments">
            {!comments.length && <p className="muted">{t('noComments')}</p>}
            {comments.map((c, i) => (
              <li key={c._id}>
                <button type="button" className={`comment ${c._id === selectedId ? 'selected' : ''}`} disabled={!c.pin} onClick={() => setSelectedId(c._id)}>
                  <span className={c.pin ? 'pin-number' : 'pin-number none'}>{i + 1}</span>
                  <span><strong>{c.authorName}</strong> <span className="muted">{date(c.createdAt)}{c.pin && ` · ${c.pin.meshId}`}</span><br />{c.text}</span>
                </button>
              </li>
            ))}
          </ol>
          <form onSubmit={(e) => { e.preventDefault(); send.mutate(); }}>
            {draft && <p className="draft">📍 {t('newPin', { mesh: draft.meshId })} <button type="button" className="link" onClick={() => setDraft(null)}>{t('removePin')}</button></p>}
            <textarea aria-label={t('writeComment')} placeholder={t('writeComment')} rows={2} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
            <button className="primary" disabled={!text.trim() || !ready || send.isPending}>{t('post')}</button>
            {send.isError && <span role="alert" className="error">{error(send.error)}</span>}
          </form>
        </aside>
      </div>
      {part && <p className="muted credit">{part.modelCredit}</p>}
    </section>
  );
}
