import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { get, post, type Me, type Part, type Rfq, type Supplier } from '../api';
import { Action, Badge } from '../components/ui';
import { useText } from '../i18n';

export const eligible = (s: Supplier) => s.state === 'Approved' || s.state === 'Active';

/** The next step sits in the list itself, which is how sending an RFQ stays within six clicks. */
export function RfqList({ me }: { me: Me }) {
  const { t, date, number } = useText();
  const [creating, setCreating] = useState(false);
  const { data: rfqs = [], isSuccess } = useQuery({ queryKey: ['rfqs'], queryFn: () => get<Rfq[]>('/rfqs') });
  return (
    <section className="card">
      <div className="row between">
        <h1>{t('rfqs')}</h1>
        {me.role === 'buyer' && !creating && <button type="button" className="primary" onClick={() => setCreating(true)}>{t('newRfq')}</button>}
      </div>
      {creating && <NewRfqForm onDone={() => setCreating(false)} />}
      {isSuccess && !rfqs.length && <p className="muted">{t('noRfqs')}</p>}
      {rfqs.length > 0 && (
        <table>
          <thead><tr>{['number', 'title', 'part', 'quantity', 'status', 'deadline', 'responses'].map((k) => <th key={k}>{t(k)}</th>)}<th /></tr></thead>
          <tbody>
            {rfqs.map((rfq) => (
              <tr key={rfq._id}>
                <td><Link to={`/rfqs/${rfq._id}`}>{rfq.number}</Link></td>
                <td>{rfq.title}</td>
                <td>{rfq.lines.map((l) => l.partNumber).join(', ')}</td>
                <td className="num">{number(rfq.lines[0]?.quantity ?? 0)}</td>
                <td><Badge value={rfq.status} /></td>
                <td>{rfq.deadline ? date(rfq.deadline) : <span className="muted">{t('noDeadline')}</span>}</td>
                <td className="num">{rfq.responded} / {rfq.invited}</td>
                <td>
                  {me.role === 'manager' && rfq.status === 'pending_approval' && <Action primary run={() => post(`/rfqs/${rfq._id}/decision`, { approve: true })}>{t('approve')}</Action>}
                  {me.role === 'buyer' && rfq.status === 'approved' && <Action primary run={() => post(`/rfqs/${rfq._id}/send`)}>{t('send')}</Action>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function NewRfqForm({ onDone }: { onDone: () => void }) {
  const { t } = useText();
  const { data: parts = [] } = useQuery({ queryKey: ['parts'], queryFn: () => get<Part[]>('/parts') });
  const { data: suppliers = [] } = useQuery({ queryKey: ['suppliers'], queryFn: () => get<Supplier[]>('/suppliers') });
  const [form, setForm] = useState({ title: '', partId: '', quantity: 1000, currency: 'EUR', responseDays: 21, bidList: [] as string[] });
  const part = parts.find((p) => p._id === form.partId) ?? parts[0];
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change });
  const create = () => post<Rfq>('/rfqs', { ...form, partId: part?._id, title: form.title.trim() || part?.name });
  return (
    <div className="panel">
      <div className="fields">
        <label>{t('part')}<select value={part?._id} onChange={(e) => set({ partId: e.target.value })}>{parts.map((p) => <option key={p._id} value={p._id}>{p.partNumber} · {p.name}</option>)}</select></label>
        <label>{t('title')}<input value={form.title} placeholder={part?.name} onChange={(e) => set({ title: e.target.value })} /></label>
        <label>{t('quantity')}<input type="number" min={1} value={form.quantity} onChange={(e) => set({ quantity: e.target.valueAsNumber })} /></label>
        <label>{t('currency')}<select value={form.currency} onChange={(e) => set({ currency: e.target.value })}>{['EUR', 'USD', 'JPY', 'INR', 'CNY'].map((c) => <option key={c}>{c}</option>)}</select></label>
        <label>{t('daysToRespond')}<input type="number" min={1} max={90} value={form.responseDays} onChange={(e) => set({ responseDays: e.target.valueAsNumber })} /></label>
      </div>
      <BidListPicker suppliers={suppliers} value={form.bidList} onChange={(bidList) => set({ bidList })} />
      <div className="row">
        <Action primary disabled={!part || !form.bidList.length} run={async () => { const { _id } = await create(); onDone(); await post(`/rfqs/${_id}/submit`); }}>{t('submitApproval')}</Action>
        <Action disabled={!part} run={async () => { await create(); onDone(); }}>{t('saveDraft')}</Action>
        <button type="button" onClick={onDone}>{t('cancel')}</button>
      </div>
    </div>
  );
}

export function BidListPicker({ suppliers, value, onChange }: { suppliers: Supplier[]; value: string[]; onChange: (ids: string[]) => void }) {
  const { t } = useText();
  return (
    <fieldset>
      <legend>{t('bidList')}</legend>
      <button type="button" onClick={() => onChange(suppliers.filter(eligible).map((s) => s._id))}>{t('addAll')}</button>
      {suppliers.map((s) => (
        <label key={s._id} className="check">
          <input type="checkbox" disabled={!eligible(s)} checked={value.includes(s._id)}
            onChange={(e) => onChange(e.target.checked ? [...value, s._id] : value.filter((id) => id !== s._id))} />
          {s.name} <Badge kind="states" value={s.state} />
        </label>
      ))}
    </fieldset>
  );
}
