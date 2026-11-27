export const REST_BASE = '/openmrs/ws/rest/v1';
export const FHIR_BASE = '/openmrs/ws/fhir2/R4';

export class OpenmrsApiError extends Error {
  status: number;
  detail: string;

  constructor(status: number, message: string, detail = '') {
    super(message);
    this.name = 'OpenmrsApiError';
    this.status = status;
    this.detail = detail;
  }
}

export async function openmrsGet<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, {
    method: 'GET',
    credentials: 'include',
    headers: { Accept: 'application/json' },
    signal,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new OpenmrsApiError(res.status, `GET ${url} failed (${res.status})`, extractErrorMessage(text));
  }
  return res.json() as Promise<T>;
}

export async function openmrsPost<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new OpenmrsApiError(res.status, extractErrorMessage(text) || `POST ${url} failed (${res.status})`, text);
  }
  return res.json() as Promise<T>;
}

export async function openmrsDelete(url: string, signal?: AbortSignal): Promise<void> {
  const res = await fetch(url, {
    method: 'DELETE',
    credentials: 'include',
    headers: { Accept: 'application/json' },
    signal,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new OpenmrsApiError(res.status, extractErrorMessage(text) || `DELETE ${url} failed (${res.status})`, text);
  }
}

function extractErrorMessage(raw: string): string {
  if (!raw) return '';
  try {
    const parsed = JSON.parse(raw);
    const err = parsed?.error;
    if (!err) return raw.slice(0, 200);
    const fieldMsgs: string[] = [];
    if (err.fieldErrors && typeof err.fieldErrors === 'object') {
      for (const errs of Object.values(err.fieldErrors)) {
        if (Array.isArray(errs)) {
          for (const item of errs) {
            if (item?.message) fieldMsgs.push(String(item.message));
          }
        }
      }
    }
    if (fieldMsgs.length > 0) return fieldMsgs.join('; ');
    if (Array.isArray(err.globalErrors) && err.globalErrors.length > 0) {
      return err.globalErrors.map((g: { message?: string }) => g?.message || '').filter(Boolean).join('; ');
    }
    if (err.message) return String(err.message);
  } catch {
    // Non-JSON error body
  }
  return raw.slice(0, 200);
}
