import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { effective, get, post, put, type Me, type Quote, type Rfq, type Supplier } from '../api';
import { PartDiscussion } from '../components/PartDiscussion';
import { QuoteComparison } from '../components/QuoteComparison';
import { Action, Badge, ReasonAction } from '../components/ui';
import { useText } from '../i18n';
import { BidListPicker } from './RfqList';

export default function RfqPage({ me }: { me: Me }) {
  const { id = '' } = useParams();
  const { t, date, number, error } = useText();
  const { data: rfq, error: failed } = useQuery({ queryKey: ['rfq', id], queryFn: () => get<Rfq>(`/rfqs/${id}`) });
  const { data: suppliers = [] } = useQuery({ queryKey: ['suppliers'], queryFn: () => get<Supplier[]>('/suppliers') });
  const { data: quotes = [] } = useQuery({ queryKey: ['quotes', id], queryFn: () => get<Quote[]>(`/rfqs/${id}/quotes`) });
  if (failed) return <p role="alert" className="error">{error(failed)}</p>;
  if (!rfq) return null;

  const invited = suppliers.filter((s) => rfq.bidList?.includes(s._id));
  const wasSent = Boolean(rfq.deadline);
  return (
    <>
      <section className="card">
        <Link to="/">← {t('back')}</Link>
        <h1>{rfq.number} · {rfq.title} <Badge value={rfq.status} /></h1>
        <p>
          {rfq.lines.map((l) => `${l.partNumber} × ${number(l.quantity)}`).join(', ')} · {rfq.currency} · {t('deadline')}: <strong>{rfq.deadline ? date(rfq.deadline) : t('noDeadline')}</strong>
        </p>
        {rfq.status === 'draft' && rfq.rejectionReason && <p className="error">{t('rejected', { reason: rfq.rejectionReason })}</p>}
        {rfq.status === 'draft' && me.role === 'buyer' ? <DraftBidList key={String(rfq.bidList)} rfq={rfq} suppliers={suppliers} /> : (
          <p>{t('bidList')}: {invited.map((s) => <span key={s._id} className="chip">{s.name} <Badge kind="states" value={s.state} /></span>)}</p>
        )}
        {rfq.approvedBy && <p className="muted">{t('approvedBy', { name: rfq.approvedBy })}</p>}
        <div className="row">
          {me.role === 'manager' && rfq.status === 'pending_approval' && <>
            <Action primary run={() => post(`/rfqs/${id}/decision`, { approve: true })}>{t('approve')}</Action>
            <ReasonAction label={t('reject')} run={(reason) => post(`/rfqs/${id}/decision`, { approve: false, reason })} />
          </>}
          {me.role === 'buyer' && rfq.status === 'approved' && <Action primary run={() => post(`/rfqs/${id}/send`)}>{t('send')}</Action>}
        </div>
      </section>
      {wasSent && <QuoteComparison me={me} rfq={rfq} suppliers={invited} quotes={quotes} />}
      {wasSent && <AwardPanel me={me} rfq={rfq} suppliers={invited} quotes={quotes} />}
      {wasSent && <PartDiscussion rfqId={id} partId={rfq.lines[0]!.partId} suppliers={invited} />}
    </>
  );
}

function DraftBidList({ rfq, suppliers }: { rfq: Rfq; suppliers: Supplier[] }) {
  const { t } = useText();
  const [bidList, setBidList] = useState(rfq.bidList ?? []);
  const save = () => put(`/rfqs/${rfq._id}/bid-list`, { bidList });
  return (
    <>
      <BidListPicker suppliers={suppliers} value={bidList} onChange={setBidList} />
      <div className="row">
        <Action primary disabled={!bidList.length} run={async () => { await save(); await post(`/rfqs/${rfq._id}/submit`); }}>{t('submitApproval')}</Action>
        <Action run={save}>{t('edit')}</Action>
      </div>
    </>
  );
}

function AwardPanel({ me, rfq, suppliers, quotes }: { me: Me; rfq: Rfq; suppliers: Supplier[]; quotes: Quote[] }) {
  const { t } = useText();
  // Quotes arrive newest first, so the first match is the latest version.
  const confirmed = suppliers.flatMap((s) => {
    const latest = quotes.find((q) => q.supplierId === s._id);
    return latest?.status === 'confirmed' ? [{ ...s, total: latest.lines.reduce((sum, l) => sum + (effective(l.fields.total) ?? 0), 0) }] : [];
  }).sort((a, b) => a.total - b.total);
  const [edited, setEdited] = useState<Record<string, number>>({});
  const [reason, setReason] = useState('');
  const shares = confirmed.map((s, i) => ({ supplierId: s._id, share: edited[s._id] ?? (i === 0 ? 100 : 0) }));
  const sum = shares.reduce((total, s) => total + s.share, 0);
  const name = (id: string) => suppliers.find((s) => s._id === id)?.name;
  const { award } = rfq;

  if (rfq.status === 'award_pending' || rfq.status === 'awarded') return (
    <section className="card">
      <h2>{t('award')}</h2>
      <p>{award?.split.map((s) => <span key={s.supplierId} className="chip">{name(s.supplierId)}: <strong>{s.share}%</strong></span>)}</p>
      <p>{t('awardPending', { name: award?.recommendedBy, reason: award?.reason })}</p>
      {me.role === 'manager' && rfq.status === 'award_pending' && <div className="row">
        <Action primary run={() => post(`/rfqs/${rfq._id}/award/decision`, { approve: true })}>{t('approveAward')}</Action>
        <ReasonAction label={t('rejectAward')} run={(r) => post(`/rfqs/${rfq._id}/award/decision`, { approve: false, reason: r })} />
      </div>}
    </section>
  );
  if (rfq.status !== 'closed' || me.role !== 'buyer') return null;
  return (
    <section className="card">
      <h2>{t('award')}</h2>
      {!confirmed.length ? <p className="muted">{t('awardNeeds')}</p> : <>
        <div className="fields">
          {confirmed.map((s, i) => (
            <label key={s._id}>{s.name} · {t('share')}
              <input type="number" min={0} max={100} value={shares[i]!.share} onChange={(e) => setEdited({ ...edited, [s._id]: e.target.valueAsNumber || 0 })} />
            </label>
          ))}
          <label>{t('reason')}<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        </div>
        {sum !== 100 && <p className="error">{t('shareSum', { sum })}</p>}
        <Action primary disabled={sum !== 100 || !reason.trim()} run={() => post(`/rfqs/${rfq._id}/award`, { split: shares.filter((s) => s.share > 0), reason })}>{t('recommend')}</Action>
      </>}
    </section>
  );
}
