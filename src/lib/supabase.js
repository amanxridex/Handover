import { createClient } from '@supabase/supabase-js';

const AWS_CAP_CACHE_KEY = 'handover_aws_full_api_v1';
const AWS_SAME_ORIGIN_KEY = 'handover_aws_same_origin_v1';
const DEFAULT_AWS_ORIGIN = 'https://rtc.playstax.xyz';
const DEFAULT_SUPABASE_URL = 'https://vjhadnhizidigrccrsna.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY =
  'sb_publishable_9U3_d1HiAZ4IlKb6DF5xLw_m_W0pIXZ';

const AWS_ONLY_BUILD = import.meta.env.VITE_AWS_ONLY === 'true';

function readBoolStorage(key) {
  try {
    return window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeBoolStorage(key, val) {
  try {
    window.localStorage.setItem(key, val ? '1' : '0');
  } catch {
    // Ignore storage error
  }
}

let awsFullApiReady =
  AWS_ONLY_BUILD ||
  (typeof window !== 'undefined' &&
    (window.location.hostname === 'rtc.playstax.xyz' ||
      window.location.hostname === 'handover.playstax.xyz' ||
      readBoolStorage(AWS_CAP_CACHE_KEY)));

let sameOriginIsAws =
  typeof window !== 'undefined' &&
  (window.location.hostname === 'rtc.playstax.xyz' ||
    window.location.hostname === 'handover.playstax.xyz' ||
    readBoolStorage(AWS_SAME_ORIGIN_KEY));

export function getAwsApiOrigin() {
  const explicit = import.meta.env.VITE_RTC_API_URL || import.meta.env.VITE_RTC_API_BASE || '';
  if (typeof window === 'undefined') {
    return explicit ? String(explicit).replace(/\/+$/, '') : DEFAULT_AWS_ORIGIN;
  }
  if (
    sameOriginIsAws ||
    window.location.hostname === 'rtc.playstax.xyz' ||
    window.location.hostname === 'handover.playstax.xyz'
  ) {
    return '';
  }
  if (window.location.port === '5173') {
    return `${window.location.protocol}//${window.location.hostname}:4000`;
  }
  if (explicit) return String(explicit).replace(/\/+$/, '');
  if (window.location.hostname.endsWith('playstax.xyz')) {
    return DEFAULT_AWS_ORIGIN;
  }
  return '';
}

export function isAwsFullApiActive() {
  return Boolean(awsFullApiReady);
}

export function resolveAwsEndpointUrl(path) {
  if (!path) return '';
  if (/^https?:\/\//i.test(path)) return path;
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  if (!awsFullApiReady) return cleanPath;
  const origin = getAwsApiOrigin();
  return origin ? `${origin}${cleanPath}` : cleanPath;
}

async function probeAwsCapabilities() {
  if (typeof window === 'undefined' || !import.meta.env.PROD) return;
  try {
    // Detect if DNS has already switched current origin (e.g. handover.playstax.xyz) to AWS NGINX
    const selfRes = await fetch('/health', { cache: 'no-store' }).catch(() => null);
    if (selfRes?.ok) {
      const selfJson = await selfRes.json().catch(() => null);
      if (selfJson?.fullApi && selfJson?.localPostgres) {
        sameOriginIsAws = true;
        awsFullApiReady = true;
        writeBoolStorage(AWS_SAME_ORIGIN_KEY, true);
        writeBoolStorage(AWS_CAP_CACHE_KEY, true);
        return;
      }
    } else if (sameOriginIsAws && window.location.hostname !== 'rtc.playstax.xyz') {
      sameOriginIsAws = false;
      writeBoolStorage(AWS_SAME_ORIGIN_KEY, false);
    }

    const awsOrigin = getAwsApiOrigin() || DEFAULT_AWS_ORIGIN;
    const rtcRes = await fetch(`${awsOrigin}/health`, { cache: 'no-store' }).catch(() => null);
    if (rtcRes?.ok) {
      const rtcJson = await rtcRes.json().catch(() => null);
      const ready = Boolean(rtcJson?.fullApi && rtcJson?.localPostgres);
      awsFullApiReady = ready || AWS_ONLY_BUILD;
      writeBoolStorage(AWS_CAP_CACHE_KEY, Boolean(ready));
    }
  } catch {
    // Keep prior capability state
  }
}

if (typeof window !== 'undefined' && import.meta.env.PROD) {
  probeAwsCapabilities();
}

const supabaseUrl =
  import.meta.env.VITE_SUPABASE_URL || DEFAULT_SUPABASE_URL;
const supabaseAnonKey =
  import.meta.env.VITE_SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY;

const legacySupabase =
  !AWS_ONLY_BUILD && supabaseUrl && supabaseAnonKey
    ? createClient(supabaseUrl, supabaseAnonKey)
    : null;

async function callAwsRpc(fnName, params = {}) {
  const origin = getAwsApiOrigin();
  const res = await fetch(`${origin}/api/rpc/${encodeURIComponent(fnName)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(params || {}),
  });
  if (res.status === 404 || res.status === 502 || res.status === 503) {
    throw new Error(`AWS_RPC_UNAVAILABLE_${res.status}`);
  }
  const json = await res.json().catch(() => null);
  if (!json) throw new Error('AWS_RPC_INVALID_JSON');
  return json;
}

function createAwsQueryBuilder(table) {
  const state = {
    table,
    mode: 'select',
    selectCols: '*',
    returnSelect: null,
    countExact: false,
    headOnly: false,
    filters: [],
    orders: [],
    limitVal: null,
    rangeFrom: null,
    rangeTo: null,
    singleMode: null,
    rows: null,
    patch: null,
    onConflict: '',
  };

  const builder = {
    select(cols = '*', opts = {}) {
      if (state.mode === 'insert' || state.mode === 'upsert' || state.mode === 'update' || state.mode === 'delete') {
        state.returnSelect = cols;
      } else {
        state.mode = 'select';
        state.selectCols = cols;
        if (opts?.count === 'exact') state.countExact = true;
        if (opts?.head) state.headOnly = true;
      }
      return builder;
    },
    insert(rows) {
      state.mode = 'insert';
      state.rows = rows;
      return builder;
    },
    upsert(rows, opts = {}) {
      state.mode = 'upsert';
      state.rows = rows;
      state.onConflict = String(opts?.onConflict || '');
      return builder;
    },
    update(patch) {
      state.mode = 'update';
      state.patch = patch;
      return builder;
    },
    delete() {
      state.mode = 'delete';
      return builder;
    },
    eq(col, val) {
      state.filters.push({ op: '=', col, val });
      return builder;
    },
    neq(col, val) {
      state.filters.push({ op: '<>', col, val });
      return builder;
    },
    lt(col, val) {
      state.filters.push({ op: '<', col, val });
      return builder;
    },
    gt(col, val) {
      state.filters.push({ op: '>', col, val });
      return builder;
    },
    gte(col, val) {
      state.filters.push({ op: '>=', col, val });
      return builder;
    },
    lte(col, val) {
      state.filters.push({ op: '<=', col, val });
      return builder;
    },
    is(col, val) {
      state.filters.push({ op: 'is', col, val });
      return builder;
    },
    ilike(col, val) {
      state.filters.push({ op: 'ilike', col, val });
      return builder;
    },
    in(col, arr) {
      state.filters.push({ op: 'in', col, val: Array.isArray(arr) ? arr : [] });
      return builder;
    },
    or(expr) {
      state.filters.push({ op: 'or', expr: String(expr || '') });
      return builder;
    },
    order(col, { ascending = true } = {}) {
      state.orders.push({ col, ascending });
      return builder;
    },
    limit(n) {
      state.limitVal = Number(n);
      return builder;
    },
    range(fromIdx, toIdx) {
      state.rangeFrom = Number(fromIdx);
      state.rangeTo = Number(toIdx);
      return builder;
    },
    maybeSingle() {
      state.singleMode = 'maybeSingle';
      return builder;
    },
    single() {
      state.singleMode = 'single';
      return builder;
    },
    async _exec() {
      try {
        const origin = getAwsApiOrigin();
        const res = await fetch(`${origin}/api/query`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(state),
        });
        const json = await res.json().catch(() => null);
        if (!json) {
          return { data: null, count: 0, error: { message: 'QUERY_INVALID_JSON' } };
        }
        return json;
      } catch (err) {
        return { data: null, count: 0, error: { message: err?.message || 'QUERY_NETWORK_ERROR' } };
      }
    },
    then(resolve, reject) {
      return builder._exec().then(resolve, reject);
    },
  };

  return builder;
}

export const isSupabaseConfigured = Boolean(AWS_ONLY_BUILD || awsFullApiReady || legacySupabase);

export const supabase = isSupabaseConfigured
  ? {
      async rpc(fnName, params = {}) {
        if (awsFullApiReady || AWS_ONLY_BUILD) {
          try {
            return await callAwsRpc(fnName, params);
          } catch (err) {
            if (!AWS_ONLY_BUILD && legacySupabase && String(err?.message || '').startsWith('AWS_RPC_UNAVAILABLE_')) {
              awsFullApiReady = false;
              writeBoolStorage(AWS_CAP_CACHE_KEY, false);
              return legacySupabase.rpc(fnName, params);
            }
            return { data: null, error: { message: err?.message || 'RPC_FAILED' } };
          }
        }
        return legacySupabase
          ? legacySupabase.rpc(fnName, params)
          : { data: null, error: { message: 'BACKEND_UNAVAILABLE' } };
      },
      from(table) {
        if (awsFullApiReady || AWS_ONLY_BUILD) {
          return createAwsQueryBuilder(table);
        }
        if (legacySupabase) {
          return legacySupabase.from(table);
        }
        return {
          insert: async () => ({ data: null, error: { message: 'BACKEND_UNAVAILABLE' } }),
        };
      },
      get storage() {
        return legacySupabase ? legacySupabase.storage : undefined;
      },
      get functions() {
        return legacySupabase ? legacySupabase.functions : undefined;
      },
    }
  : null;
