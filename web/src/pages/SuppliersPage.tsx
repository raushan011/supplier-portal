import { useQuery } from '@tanstack/react-query';
import { get, post, type Me, type Supplier, type SupplierState } from '../api';
import { Badge, ReasonAction } from '../components/ui';
import { useText } from '../i18n';

/** Only what a manager may do by hand. Active is missing on purpose: it follows an approved award. */
const MANUAL: Record<SupplierState, SupplierState[]> = {
  Candidate: ['Approved', 'Blocked'], Approved: ['Blocked'], Active: ['Blocked'], Blocked: ['Candidate'],
};

export function SuppliersPage({ me }: { me: Me }) {
  const { t } = useText();
  const { data: suppliers = [] } = useQuery({ queryKey: ['suppliers'], queryFn: () => get<Supplier[]>('/suppliers') });
  return (
    <section className="card">
      <h1>{t('suppliers')}</h1>
      <table>
        <thead><tr><th>{t('suppliers')}</th><th>{t('country')}</th><th>{t('state')}</th><th /></tr></thead>
        <tbody>
          {suppliers.map((s) => (
            <tr key={s._id}>
              <td>{s.name}</td><td>{s.country}</td><td><Badge kind="states" value={s.state} /></td>
              <td className="row">
                {me.role === 'manager' && MANUAL[s.state].map((to) => (
                  <ReasonAction key={to} label={t('changeTo', { state: t(`states.${to}`) })} run={(reason) => post(`/suppliers/${s._id}/state`, { to, reason })} />
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
