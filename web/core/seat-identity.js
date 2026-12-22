const ROLES = { customer: '客户席', adjuster: '理赔顾问席', manager: '经理管理席', observer: '超管只读观察席', participant: '办理席' };
const REFRESH_INTERVAL = 30_000;
const RETRY_INTERVAL = 10_000;
const STATUSES = new Set(['checking', 'ready', 'unassigned', 'unauthenticated', 'unavailable']);
const NOOP = Object.freeze({ update() {}, clear() {}, refresh: () => Promise.resolve() });
const clean = (v, max) => (typeof v === 'string' ? Array.from(v.replace(/[\u0000-\u001F\u007F-\u009F]/g, '').trim()).slice(0, max).join('') : '');

export function formatSeatScope({ singleCase, packId, fallback = '当前演练批次' } = {}) {
  const resolvedPack = clean(singleCase?.packId || packId, 16);
  if (singleCase) return resolvedPack ? `独立单案 · ${resolvedPack} 组` : '独立单案';
  return resolvedPack ? `${resolvedPack} 组` : fallback;
}

export function createSeatIdentity(element, options) {
  if (!element || typeof element.querySelector !== 'function') return NOOP;
  const fetchFn = options?.fetch ?? ((...args) => globalThis.fetch(...args));
  const now = options?.now ?? Date.now;
  element.classList.add('seat-identity');
  if (!element.hasAttribute('role')) element.setAttribute('role', 'status');
  const doc = element.ownerDocument;
  const nameEl = element.querySelector('strong') || element.appendChild(doc.createElement('strong'));
  const metaEl = element.querySelector('span') || element.appendChild(doc.createElement('span'));

  let generation = 0;
  let request;
  let nextCheck = 0;
  let displayName = '';
  let role = '';
  let scope = '';
  let appStatus = '';
  let authState = '';

  const setTexts = (name, meta) => {
    element.hidden = !name && !meta;
    if (nameEl.textContent !== name) nameEl.textContent = name;
    if (metaEl.textContent !== meta) metaEl.textContent = meta;
    const fullTitle = [name, meta].filter(Boolean).join(" · ");
    if (typeof element.setAttribute === "function") {
      if (fullTitle) element.setAttribute("title", fullTitle);
      else element.removeAttribute?.("title");
    }
  };
  const render = () => {
    const state = authState === 'checking' || authState === 'unauthenticated' || authState === 'unavailable' ? authState : (appStatus || authState);
    if (!state) return setTexts('', '');
    element.dataset.state = state;
    if (state === 'checking') return setTexts('', '身份核验中');
    if (state === 'unauthenticated') return setTexts('', '未登录演练平台');
    if (state === 'unavailable') return setTexts('', '身份服务暂不可用');
    if (!displayName) return setTexts('', '身份核验中');
    const seat = state === 'ready' && role ? ROLES[role] : '本场无办理席位';
    setTexts(`当前登录 · ${displayName}`, scope ? `${seat} · ${scope}` : seat);
  };
  const resetAuth = () => {
    generation += 1;
    request?.controller.abort();
    request = undefined;
    nextCheck = 0;
    displayName = '';
  };
  const clear = () => {
    resetAuth();
    role = '';
    scope = '';
    appStatus = '';
    authState = '';
    render();
  };
  const refresh = () => {
    if (request) return request.promise;
    const controller = new AbortController();
    const current = ++generation;
    const timeout = setTimeout(() => controller.abort(), 4000);
    displayName = '';
    authState = 'checking';
    render();
    const promise = Promise.resolve().then(async () => {
      try {
        const res = await fetchFn('/api/auth/me', {
          cache: 'no-store',
          credentials: 'same-origin',
          redirect: 'manual',
          signal: controller.signal,
        });
        if (current !== generation) return;
        if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400) ||
            res.status === 401 || res.status === 403) {
          authState = 'unauthenticated';
          return;
        }
        if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) {
          authState = 'unavailable';
          return;
        }
        const body = await res.json();
        if (current !== generation) return;
        const data = body?.success === true ? body.data : null;
        if (data?.tokenType !== 'session' || data.mustChangePassword !== false) {
          authState = 'unauthenticated';
          return;
        }
        displayName = clean(data.displayName, 48) || '姓名未登记';
        authState = 'ready';
      } catch {
        if (current === generation) authState = 'unavailable';
      } finally {
        clearTimeout(timeout);
        if (current === generation) {
          request = undefined;
          nextCheck = now() + (authState === 'ready' ? REFRESH_INTERVAL : RETRY_INTERVAL);
          render();
        }
      }
    });
    request = { controller, promise };
    return promise;
  };
  const update = (next = {}) => {
    const nextStatus = STATUSES.has(next?.status) ? next.status : 'unavailable';
    const nextRole = nextStatus === 'ready' && Object.hasOwn(ROLES, next?.role) ? next.role : '';
    const nextScope = clean(next?.scope, 40).replace(/[.;。；]/g, '');
    if (nextStatus === 'checking' || nextStatus === 'unauthenticated' || nextStatus === 'unavailable') {
      resetAuth();
      role = '';
      scope = '';
      appStatus = nextStatus;
      authState = nextStatus;
      return render();
    }
    if (nextRole !== role || nextStatus !== appStatus) resetAuth();
    appStatus = nextStatus;
    role = nextRole;
    scope = nextScope;
    if (now() >= nextCheck) return refresh();
    render();
  };

  clear();
  return { update, clear, refresh };
}
