const TOKEN_STORAGE_KEY = 'rfk_session_token';
let inMemoryAuthToken: string | null = null;
try {
  inMemoryAuthToken = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(TOKEN_STORAGE_KEY) : null;
} catch {
  inMemoryAuthToken = null;
}

export function setAuthToken(token: string | null) {
  inMemoryAuthToken = token;
  try {
    if (typeof sessionStorage !== 'undefined') {
      if (token) sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
      else sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

export function getAuthToken(): string | null {
  return inMemoryAuthToken;
}

export function getApiBaseUrl(): string {
  const configured = import.meta.env.VITE_PUBLIC_API_URL as string | undefined;
  if (configured && configured.trim().length > 0) {
    return configured.trim().replace(/\/+$/, '');
  }
  return '';
}

export function getWsBaseUrl(): string {
  const configured = import.meta.env.VITE_PUBLIC_WS_URL as string | undefined;
  if (configured && configured.trim().length > 0) {
    return configured.trim().replace(/\/+$/, '');
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryAuthToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryAuthToken}`);
  }

  let res: Response | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      res = await fetch(`${getApiBaseUrl()}${path}`, {
        ...options,
        headers,
        credentials: 'include',
        cache: 'no-store',
      });
      if (res.status >= 500 && res.status <= 504 && attempt < 2) {
        await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
        continue;
      }
      break;
    } catch (err) {
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
        continue;
      }
      const inIframe = typeof window !== 'undefined' && window.self !== window.top;
      if (inIframe) {
        throw new Error(
          'Sesi preview iframe terputus/diblokir. Buka FULLSCREEN untuk menyambungkan ke server.'
        );
      }
      throw err instanceof Error ? err : new Error('Gagal terhubung ke server.');
    }
  }

  if (!res) {
    throw new Error('Server tidak merespons. Coba lagi.');
  }

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    const text = await res.text().catch(() => '');
    if (!res.ok) {
      if (res.status === 403) {
        throw new Error('Sesi preview diblokir (403). Buka FULLSCREEN untuk masuk.');
      }
      throw new Error(`Server error (${res.status}). Coba tekan lagi dalam beberapa detik.`);
    }
    if (text.trim().startsWith('<')) {
      throw new Error(
        'Backend API mengembalikan halaman HTML, bukan JSON. Buka FULLSCREEN jika membuka lewat preview.'
      );
    }
    throw new Error('Respons server bukan format JSON yang valid.');
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}
