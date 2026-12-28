import type { DateKey } from '../../shared/dates.ts';
import type { AppData, Entry, Habit, Settings } from '../../shared/types.ts';
import type { FieldErrors, HabitInput } from '../../shared/validation.ts';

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

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-timezone': timeZone },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'Can\u2019t reach the Tracky server. Is it running?');
  }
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
};
