import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { post, type Session } from '../api';
import { useText } from '../i18n';

const DEMO = ['buyer', 'manager', 'aoki', 'baltic', 'chola', 'delta'];

export function Login({ onSignIn }: { onSignIn: (s: Session) => void }) {
  const { t, error } = useText();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const login = useMutation({ mutationFn: (body: { email: string; password: string }) => post<Session>('/login', body), onSuccess: onSignIn });
  return (
    <main className="login card">
      <h1>{t('app')}</h1>
      <form onSubmit={(e) => { e.preventDefault(); login.mutate({ email, password }); }}>
        <label>{t('email')}<input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label>{t('password')}<input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        <button className="primary" disabled={login.isPending}>{t('signIn')}</button>
        {login.isError && <p role="alert" className="error">{error(login.error)}</p>}
      </form>
      <p className="muted">{t('demoUsers')}</p>
      <div className="row">
        {DEMO.map((name) => <button key={name} type="button" onClick={() => login.mutate({ email: `${name}@demo.test`, password: 'demo1234' })}>{name}</button>)}
      </div>
    </main>
  );
}
