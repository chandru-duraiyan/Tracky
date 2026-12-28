import type { DateKey } from '../../shared/dates.ts';
import type { AppData, Entry, Habit, Settings } from '../../shared/types.ts';
import type { FieldErrors, HabitInput } from '../../shared/validation.ts';
import { getAccessToken, handleUnauthorized, signOut } from './auth.ts';

export class ApiError extends Error {
  status: number;
  fields?: FieldErrors;
  constructor(status: number, message: string, fields?: FieldErrors) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

async function send(method: string, path: string, body?: unknown): Promise<Response> {
  const attempt = async (token: string | null) =>
    fetch(`/api${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        'x-timezone': timeZone,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  let res: Response;
  try {
    res = await attempt(await getAccessToken());
    if (res.status === 401) {
      // The token may have just expired: refresh once and retry.
      const fresh = await handleUnauthorized();
      if (fresh) res = await attempt(fresh);
      if (res.status === 401) await signOut();
    }
  } catch {
    throw new ApiError(0, 'Can\u2019t reach the Tracky server. Check your connection.');
  }
  return res;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await send(method, path, body);
  if (res.status === 204) return undefined as T;
  let payload: any = null;
  try {
    payload = await res.json();
  } catch {
    /* non-JSON response */
  }
  if (!res.ok) throw new ApiError(res.status, payload?.error ?? `Request failed (${res.status}).`, payload?.fields);
  return payload as T;
}

/** Download a file from the API (needs the auth header, so not a plain link). */
async function download(path: string): Promise<void> {
  const res = await send('GET', path);
  if (!res.ok) {
    const payload = await res.json().catch(() => null);
    throw new ApiError(res.status, payload?.error ?? `Download failed (${res.status}).`);
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'tracky-export';
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const api = {
  state: () => request<AppData>('GET', '/state'),
  createHabit: (input: HabitInput) => request<Habit>('POST', '/habits', input),
  updateHabit: (id: number, input: HabitInput) => request<Habit>('PUT', `/habits/${id}`, input),
  deleteHabit: (id: number) => request<void>('DELETE', `/habits/${id}`),
  activate: (id: number) => request<Habit>('POST', `/habits/${id}/activate`),
  deactivate: (id: number) => request<Habit>('POST', `/habits/${id}/deactivate`),
  reorder: (ids: number[]) => request<Habit[]>('PUT', '/habit-order', { ids }),
  putEntry: (habitId: number, date: DateKey, value: number) => request<Entry>('PUT', '/entries', { habitId, date, value }),
  deleteEntry: (habitId: number, date: DateKey) =>
    request<void>('DELETE', `/entries?habitId=${habitId}&date=${encodeURIComponent(date)}`),
  putSettings: (patch: Partial<Settings>) => request<Settings>('PUT', '/settings', patch),
  importData: (data: unknown) => request<AppData>('POST', '/import', data),
  reset: () => request<AppData>('POST', '/reset', { confirm: 'RESET' }),
  exportJson: () => download('/export'),
  exportCsv: () => download('/export.csv'),
};
