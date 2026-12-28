import { useState, type FormEvent } from 'react';
import { IconMail, Logo } from '../components/Icons.tsx';
import { Button, Field } from '../components/ui.tsx';
import { authConfigured, sendPasswordReset, signIn, signUp, updatePassword } from '../lib/auth.ts';

type Mode = 'sign-in' | 'sign-up' | 'forgot';

const MIN_PASSWORD = 8;
const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-brand">
          <Logo size={40} />
          <div>
            <div className="auth-name">Tracky</div>
            <div className="auth-tag">Small Steps. Daily Progress. Better You.</div>
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Login({ notice }: { notice?: string }) {
  const [mode, setMode] = useState<Mode>('sign-in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [message, setMessage] = useState<{ kind: 'error' | 'info'; text: string } | null>(notice ? { kind: 'error', text: notice } : null);
  const [sent, setSent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!authConfigured) {
    return (
      <Shell>
        <div className="auth-alert error" role="alert">
          Sign-in isn’t configured. Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_PUBLISHABLE_KEY</code>, then rebuild (see README).
        </div>
      </Shell>
    );
  }

  const switchTo = (m: Mode) => {
    setMode(m);
    setErrors({});
    setMessage(null);
    setSent(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const addr = email.trim();
    const errs: typeof errors = {};
    if (!isEmail(addr)) errs.email = 'Enter a valid email address.';
    if (mode !== 'forgot' && !password) errs.password = 'Enter your password.';
    if (mode === 'sign-up' && password && password.length < MIN_PASSWORD) errs.password = `Use at least ${MIN_PASSWORD} characters.`;
    setErrors(errs);
    if (Object.keys(errs).length) return;

    setBusy(true);
    setMessage(null);
    try {
      if (mode === 'sign-in') await signIn(addr, password);
      else if (mode === 'sign-up') {
        if ((await signUp(addr, password)) === 'confirm') setSent(addr);
      } else {
        await sendPasswordReset(addr);
        setSent(addr);
      }
    } catch (err) {
      setMessage({ kind: 'error', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  if (sent) {
    return (
      <Shell>
        <div className="auth-sent">
          <span className="auth-sent-icon"><IconMail size={22} /></span>
          <h1>Check your email</h1>
          <p className="muted">
            {mode === 'forgot' ? 'We sent a password reset link to ' : 'We sent a confirmation link to '}
            <strong>{sent}</strong>. Open it on this device to continue.
          </p>
          <Button variant="ghost" onClick={() => switchTo('sign-in')}>Back to sign in</Button>
        </div>
      </Shell>
    );
  }

  const title = mode === 'sign-in' ? 'Welcome back' : mode === 'sign-up' ? 'Create your account' : 'Reset your password';
  const sub =
    mode === 'sign-in' ? 'Sign in to see today’s habits.' : mode === 'sign-up' ? 'Your habits stay private to your account.' : 'We’ll email you a link to set a new password.';

  return (
    <Shell>
      <h1 className="auth-title">{title}</h1>
      <p className="muted auth-sub">{sub}</p>
      {message && <div className={`auth-alert ${message.kind}`} role="alert">{message.text}</div>}
      <form className="auth-form" onSubmit={submit} noValidate>
        <Field label="Email" htmlFor="auth-email" error={errors.email}>
          <input id="auth-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
        </Field>
        {mode !== 'forgot' && (
          <Field
            label="Password"
            htmlFor="auth-password"
            error={errors.password}
            hint={mode === 'sign-up' ? `At least ${MIN_PASSWORD} characters.` : undefined}
          >
            <input
              id="auth-password"
              type="password"
              autoComplete={mode === 'sign-up' ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
        )}
        {mode === 'sign-in' && (
          <button type="button" className="link small auth-forgot" onClick={() => switchTo('forgot')}>Forgot password?</button>
        )}
        <Button type="submit" variant="primary" className="auth-submit" disabled={busy}>
          {busy ? 'Please wait…' : mode === 'sign-in' ? 'Sign in' : mode === 'sign-up' ? 'Create account' : 'Send reset link'}
        </Button>
      </form>
      <p className="auth-switch muted small">
        {mode === 'sign-in' ? (
          <>New to Tracky? <button type="button" className="link" onClick={() => switchTo('sign-up')}>Create an account</button></>
        ) : (
          <>Already have an account? <button type="button" className="link" onClick={() => switchTo('sign-in')}>Sign in</button></>
        )}
      </p>
    </Shell>
  );
}

/** Shown after opening a password-reset link (the user is signed in by it). */
export function SetNewPassword({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password.length < MIN_PASSWORD) {
      setError(`Use at least ${MIN_PASSWORD} characters.`);
      return;
    }
    setBusy(true);
    try {
      await updatePassword(password);
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell>
      <h1 className="auth-title">Set a new password</h1>
      <p className="muted auth-sub">You’re signed in from the reset link. Choose a new password.</p>
      <form className="auth-form" onSubmit={submit} noValidate>
        <Field label="New password" htmlFor="auth-new-password" error={error ?? undefined} hint={`At least ${MIN_PASSWORD} characters.`}>
          <input id="auth-new-password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
        </Field>
        <Button type="submit" variant="primary" className="auth-submit" disabled={busy}>{busy ? 'Saving…' : 'Save password'}</Button>
      </form>
    </Shell>
  );
}
