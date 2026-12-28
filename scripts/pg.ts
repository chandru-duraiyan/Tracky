/** Shared connection for the maintenance scripts (uses DATABASE_URL from .env). */
import postgres from 'postgres';

export function connect() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is not set. Copy .env.example to .env and fill it in (see README).');
    process.exit(1);
  }
  const local = /@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(url);
  return postgres(url, { prepare: false, max: 1, ssl: local ? false : 'require', onnotice: () => {} });
}
