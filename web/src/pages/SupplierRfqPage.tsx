import { useMutation, useQuery } from '@tanstack/react-query';
import { useRef } from 'react';
import { Link, useParams } from 'react-router-dom';
import { COST_FIELDS, download, get, post, type Quote, type Rfq } from '../api';
import { PartDiscussion } from '../components/PartDiscussion';
import { Badge } from '../components/ui';
import { useText } from '../i18n';

export default function SupplierRfqPage() {
  const { id = '' } = useParams();
  const { t, date, number, error } = useText();
  const { data: rfq, error: failed } = useQuery({ queryKey: ['rfq', id], queryFn: () => get<Rfq>(`/rfqs/${id}`) });
  const { data: quotes = [] } = useQuery({ queryKey: ['quotes', id], queryFn: () => get<Quote[]>(`/rfqs/${id}/quotes`) });
  if (failed) return <p role="alert" className="error">{error(failed)}</p>;
  if (!rfq) return null;
  return (
    <>
      <section className="card">
        <Link to="/">← {t('back')}</Link>
        <h1>{rfq.number} · {rfq.title} <Badge value={rfq.status} /></h1>
        <p>{rfq.lines.map((l) => `${l.partNumber} × ${number(l.quantity)}`).join(', ')} · {rfq.currency} · {t('deadline')}: <strong>{rfq.deadline && date(rfq.deadline)}</strong></p>
        {rfq.status === 'awarded' && <p className="ok">{t('youWon', { share: rfq.awardShare })}</p>}
        {rfq.status === 'not_awarded' && <p>{t('notAwarded')}</p>}
        {rfq.status === 'open' ? <UploadForm rfqId={id} again={quotes.length > 0} /> : <p className="muted">{t('closedForQuotes')}</p>}
      </section>
      {quotes.length > 0 && (
        <section className="card">
          <h2>{t('yourVersions')}</h2>
          {quotes.map((q) => <Version key={q._id} quote={q} />)}
        </section>
      )}
      <PartDiscussion rfqId={id} partId={rfq.lines[0]!.partId} />
    </>
  );
}

function UploadForm({ rfqId, again }: { rfqId: string; again: boolean }) {
  const { t, error } = useText();
  const form = useRef<HTMLFormElement>(null);
  const upload = useMutation({ mutationFn: (data: FormData) => post(`/rfqs/${rfqId}/quotes`, data), onSuccess: () => form.current?.reset() });
  return (
    <form ref={form} className="panel" onSubmit={(e) => { e.preventDefault(); upload.mutate(new FormData(e.currentTarget)); }}>
      <div className="fields">
        <label>{t('leadTime')}<input name="leadTimeDays" type="number" min={1} max={730} defaultValue={30} required /></label>
        <label>{t('note')}<input name="note" maxLength={2000} /></label>
        <label>{t('workbook')}<input name="file" type="file" accept=".xlsx" required /></label>
      </div>
      <div className="row">
        <button className="primary" disabled={upload.isPending}>{t(again ? 'uploadNew' : 'upload')}</button>
        <a href="/cost-breakdown-template.xlsx" download>{t('template')}</a>
        {upload.isError && <span role="alert" className="error">{error(upload.error)}</span>}
      </div>
    </form>
  );
}

function Version({ quote }: { quote: Quote }) {
  const { t, date } = useText();
  const flagged = [
    ...(quote.currency?.flags ?? []).map((f) => ({ ...f, field: 'currency' })),
    ...quote.lines.flatMap((l) => COST_FIELDS.flatMap((field) => l.fields[field].flags.map((f) => ({ ...f, field })))),
  ];
  return (
    <article className="version" aria-live="polite">
      <strong>{t('version', { n: quote.version })}</strong> <Badge value={quote.status} />{' '}
      <button type="button" className="link" onClick={() => void download(quote.fileId, quote.fileName)}>{quote.fileName}</button>{' '}
      <span className="muted">{t('received', { date: date(quote.receivedAt) })}</span>
      {quote.status === 'queued' && <p className="muted">{t('serviceWait')}</p>}
      {quote.status === 'failed' && <p className="error">{quote.extractionError}</p>}
      {quote.status === 'review' && (flagged.length ? (
        <><p>{t('flagged')}</p><ul>{flagged.map((f) => <li key={f.field + f.code}><strong>{t(`fields.${f.field}`)}</strong>: {t(`flags.${f.code}`, { defaultValue: f.code })} <span className="muted">{f.message}</span></li>)}</ul></>
      ) : <p className="ok">{t('allRead')}</p>)}
    </article>
  );
}
