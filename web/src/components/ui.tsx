import { useMutation } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useText } from '../i18n';

export function Badge({ value, kind = 'statuses' }: { value: string; kind?: 'statuses' | 'states' }) {
  const { t } = useText();
  return <span className={`badge ${value}`}>{t(`${kind}.${value}`)}</span>;
}

/** A button that runs a request, cannot be pressed twice, and shows the server's reason if it is refused. */
export function Action({ run, children, primary, disabled }: { run: () => Promise<unknown>; children: ReactNode; primary?: boolean; disabled?: boolean }) {
  const { error } = useText();
  const action = useMutation({ mutationFn: run });
  return (
    <span className="action">
      <button type="button" className={primary ? 'primary' : ''} disabled={disabled || action.isPending} onClick={() => action.mutate()}>{children}</button>
      {action.isError && <span role="alert" className="error">{error(action.error)}</span>}
    </span>
  );
}

/** For steps that need a written reason. */
export function ReasonAction({ run, label }: { run: (reason: string) => Promise<unknown>; label: string }) {
  const { t } = useText();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  if (!open) return <button type="button" onClick={() => setOpen(true)}>{label}</button>;
  return (
    <span className="action">
      <input autoFocus aria-label={t('reason')} placeholder={t('reason')} value={reason} onChange={(e) => setReason(e.target.value)} />
      <Action primary disabled={!reason.trim()} run={async () => { await run(reason); setOpen(false); setReason(''); }}>{label}</Action>
      <button type="button" onClick={() => setOpen(false)}>{t('cancel')}</button>
    </span>
  );
}
