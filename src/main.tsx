import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { consumeAuthRedirect, useSession } from './lib/auth.ts';
import { StoreProvider } from './lib/store.tsx';
import { Login, SetNewPassword } from './pages/Login.tsx';
import './styles.css';

// Links from Supabase emails (confirm sign-up / reset password) land here.
const redirect = consumeAuthRedirect();

function Root() {
  const session = useSession();
  const [recovering, setRecovering] = useState(redirect.type === 'recovery');

  if (!session) return <Login notice={redirect.error} />;
  if (recovering) return <SetNewPassword onDone={() => setRecovering(false)} />;
  // Keyed by user, so switching accounts never shows the previous user's data.
  return (
    <StoreProvider key={session.user.id}>
      <App />
    </StoreProvider>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <Root />
    </ErrorBoundary>
  </StrictMode>,
);
