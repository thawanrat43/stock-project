
const API_BASE_URL = 'http://localhost:4000';
const AUTH_STORAGE_KEY = 'apex-stock-auth-th-v1';

export function getAuthToken() {
  try {
    const raw =
      localStorage.getItem(AUTH_STORAGE_KEY) ||
      sessionStorage.getItem(AUTH_STORAGE_KEY);

    if (!raw) return null;

    const authData = JSON.parse(raw);

    if (authData?.loggedOut || !authData?.token) {
      return null;
    }

    return authData.token;
  } catch {
    return null;
  }
}

export async function apiFetch(path, options = {}) {
  const token = getAuthToken();

  const headers = new Headers(options.headers || {});

  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  if (
    options.body &&
    !(options.body instanceof FormData) &&
    !headers.has('Content-Type')
  ) {
    headers.set('Content-Type', 'application/json');
  }

  return fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
  });
}
