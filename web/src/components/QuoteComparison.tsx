import { useMutation } from '@tanstack/react-query';
import {
  CellStyleModule, ClientSideRowModelModule, ModuleRegistry, NumberEditorModule, RowAutoHeightModule, SelectEditorModule, TextEditorModule, themeQuartz,
  type ColDef, type ICellRendererParams, type ValueSetterParams,
} from 'ag-grid-community';
import { AgGridReact } from 'ag-grid-react';
import { useMemo } from 'react';
import { COST_FIELDS, download, effective, isOpen, post, type CostField, type Extracted, type Me, type Quote, type Rfq, type Supplier } from '../api';
import { useText } from '../i18n';
import { Action, Badge } from './ui';

ModuleRegistry.registerModules([ClientSideRowModelModule, NumberEditorModule, SelectEditorModule, TextEditorModule, CellStyleModule, RowAutoHeightModule]);
const theme = themeQuartz.withParams({ fontFamily: 'inherit', headerHeight: 38, spacing: 6 });

interface Row { id: string; label: string; field: CostField | 'currency' | 'leadTime'; partNumber?: string; quotes: Record<string, Quote> }
const cell = (row: Row, supplierId: string): Extracted<number | string> | undefined => {
  const quote = row.quotes[supplierId];
  if (!quote || row.field === 'leadTime') return undefined;
  if (row.field === 'currency') return quote.currency;
  return quote.lines.find((l) => l.partNumber === row.partNumber)?.fields[row.field];
};
const canEdit = (me: Me, quote?: Quote) => me.role === 'buyer' && (quote?.status === 'review' || quote?.status === 'failed');

/** One row per cost item, one column per supplier, always the latest version. */
export function QuoteComparison({ me, rfq, suppliers, quotes }: { me: Me; rfq: Rfq; suppliers: Supplier[]; quotes: Quote[] }) {
  const { t, money, error } = useText();
  const correct = useMutation({
    mutationFn: ({ quote, row, value }: { quote: Quote; row: Row; value: number | string }) =>
      post(`/quotes/${quote._id}/corrections`, { field: row.field, value, ...(row.field !== 'currency' && { partNumber: row.partNumber }) }),
  });
  const save = correct.mutate;
  const latest = useMemo(() => {
    const result: Record<string, Quote> = {};
    for (const q of quotes) result[q.supplierId] ??= q; // newest first
    return result;
  }, [quotes]);

  const rows = useMemo<Row[]>(() => [
    { id: 'leadTime', label: t('leadTime'), field: 'leadTime', quotes: latest },
    { id: 'currency', label: t('fields.currency'), field: 'currency', quotes: latest },
    ...rfq.lines.flatMap(({ partNumber }) => COST_FIELDS.map((field) => ({
      id: `${partNumber}.${field}`, field, partNumber, quotes: latest,
      label: rfq.lines.length > 1 ? `${partNumber} · ${t(`fields.${field}`)}` : t(`fields.${field}`),
    }))),
  ], [rfq.lines, latest, t]);

  const columns = useMemo<ColDef<Row>[]>(() => [
    { headerName: '', field: 'label', pinned: 'left', width: 170, cellClass: 'label' },
    ...suppliers.map(({ _id, name }): ColDef<Row> => ({
      colId: _id, headerName: name, flex: 1, minWidth: 230, autoHeight: true,
      valueGetter: ({ data }) => (data?.field === 'leadTime' ? data.quotes[_id]?.leadTimeDays : data && effective(cell(data, _id))) ?? null,
      equals: () => false, // flags can change while the figure stays the same
      editable: ({ data }) => Boolean(data && cell(data, _id) && canEdit(me, data.quotes[_id])),
      cellEditorSelector: ({ data }) => (data.field === 'currency'
        ? { component: 'agSelectCellEditor', params: { values: ['EUR', 'USD', 'JPY', 'INR', 'CNY'] } }
        : { component: 'agNumberCellEditor', params: { min: 0, precision: 2 } }),
      valueSetter: ({ data, newValue }: ValueSetterParams<Row>) => {
        const quote = data.quotes[_id];
        if (quote && newValue !== null && newValue !== '') save({ quote, row: data, value: newValue as number | string });
        return false; // the grid shows the new figure once the server has stored it
      },
      cellClassRules: {
        flagged: ({ data }) => Boolean(data && isOpen(cell(data, _id))),
        corrected: ({ data }) => Boolean(data && cell(data, _id)?.corrections?.length),
        total: ({ data }) => data?.field === 'total',
      },
      cellRenderer: ({ data }: ICellRendererParams<Row>) => {
        const quote = data?.quotes[_id];
        if (!data || !quote) return null;
        if (data.field === 'leadTime') return quote.leadTimeDays;
        const field = cell(data, _id);
        if (!field) return null;
        const currency = effective(quote.currency) ?? rfq.currency;
        const show = (v: number | string | null) => (v === null ? '—' : typeof v === 'number' ? money(v, currency) : v);
        const accept = (value: number | string) => save({ quote, row: data, value });
        const suggestion = field.flags.find((f) => f.suggestion !== undefined)?.suggestion;
        const open = isOpen(field);
        return (
          <div className="figure">
            <span title={field.header ? `${field.header} · ${field.cell ?? ''} · ${Math.round(field.confidence * 100)}%` : undefined}>{show(effective(field))}</span>
            {field.corrections?.length ? <small className="muted">{t('was', { value: field.value === null ? t('empty') : show(field.value) })} · {field.corrections.at(-1)!.by}</small> : null}
            {open && <small className="doubt">{field.flags.map((f) => <span key={f.code} title={f.message}>⚠ {t(`flags.${f.code}`, { defaultValue: f.code })}</span>)}</small>}
            {open && canEdit(me, quote) && <span className="row">
              {suggestion !== undefined && <button type="button" onClick={() => accept(suggestion)}>{t('use', { value: show(suggestion) })}</button>}
              {data.field === 'currency' && field.value !== rfq.currency && <button type="button" onClick={() => accept(rfq.currency)}>{t('figuresAreIn', { currency: rfq.currency })}</button>}
              {field.value !== null && !field.flags.some((f) => f.code === 'CURRENCY_MISMATCH') && <button type="button" onClick={() => accept(field.value!)}>{t('accept')}</button>}
            </span>}
          </div>
        );
      },
    })),
  ], [suppliers, me, rfq.currency, t, money, save]);

  return (
    <section className="card">
      <h2>{t('comparison')}</h2>
      <div className="quote-cards">
        {suppliers.map((s) => <QuoteCard key={s._id} me={me} name={s.name} quote={latest[s._id]} />)}
      </div>
      {quotes.length === 0 ? <p className="muted">{t('noQuotes')}</p> : <>
        {me.role === 'buyer' && <p className="muted">{t('gridHint')}</p>}
        {correct.isError && <p role="alert" className="error">{error(correct.error)}</p>}
        <AgGridReact<Row> theme={theme} rowData={rows} columnDefs={columns} getRowId={({ data }) => data.id} domLayout="autoHeight"
          defaultColDef={{ sortable: false, suppressMovable: true }} stopEditingWhenCellsLoseFocus animateRows={false} />
      </>}
    </section>
  );
}

function QuoteCard({ me, name, quote }: { me: Me; name: string; quote?: Quote }) {
  const { t, date } = useText();
  if (!quote) return <div className="panel"><strong>{name}</strong><p className="muted">{t('noResponse')}</p></div>;
  const open = [quote.currency, ...quote.lines.flatMap((l) => Object.values(l.fields))].filter((f) => isOpen(f)).length;
  return (
    <div className="panel">
      <strong>{name}</strong> · {t('version', { n: quote.version })} <Badge value={quote.status} />
      <p className="muted">
        <button type="button" className="link" onClick={() => void download(quote.fileId, quote.fileName)}>{quote.fileName}</button> · {date(quote.receivedAt)}
      </p>
      {quote.extractionError && <p className="error">{quote.extractionError}</p>}
      {quote.note && <p>{quote.note}</p>}
      {(quote.status === 'review' || quote.status === 'failed') && <p>{open ? t('toReview', { count: open }) : t('ready')}</p>}
      {canEdit(me, quote) && <Action primary disabled={open > 0} run={() => post(`/quotes/${quote._id}/confirm`)}>{t('confirm')}</Action>}
    </div>
  );
}
