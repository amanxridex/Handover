const IDENT_RE = /^[a-z_][a-z0-9_]{0,63}$/i;

const TABLE_RELATIONS = {
  posts: {
    profiles: { fk: 'author_id', pk: 'id' },
  },
  audio_rooms: {
    profiles: { fk: 'host_id', pk: 'id' },
  },
};

const fnMetaCache = new Map();

function safeIdent(name) {
  const clean = String(name || '').trim();
  if (!IDENT_RE.test(clean)) {
    throw new Error(`INVALID_SQL_IDENTIFIER:${clean}`);
  }
  return `"${clean}"`;
}

async function getFunctionMetadata(pgPool, fnName) {
  if (!IDENT_RE.test(fnName)) {
    throw new Error(`INVALID_RPC_NAME:${fnName}`);
  }
  const cached = fnMetaCache.get(fnName);
  if (cached) return cached;

  const { rows } = await pgPool.query(
    `select
       p.oid,
       p.proretset,
       p.proargnames,
       p.proargtypes::oid[] as arg_type_oids,
       array(
         select pg_catalog.format_type(t, null)
         from unnest(p.proargtypes::oid[]) with ordinality as u(t, ord)
         order by u.ord
       ) as arg_type_names
     from pg_catalog.pg_proc p
     join pg_catalog.pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = $1
     order by p.pronargs desc
     limit 1`,
    [fnName]
  );

  if (!rows[0]) return null;
  const meta = {
    proretset: Boolean(rows[0].proretset),
    argNames: Array.isArray(rows[0].proargnames) ? rows[0].proargnames : [],
    argTypeNames: Array.isArray(rows[0].arg_type_names) ? rows[0].arg_type_names : [],
  };
  fnMetaCache.set(fnName, meta);
  return meta;
}

function encodeArgValue(val, typeName = '') {
  if (val === undefined || val === null) return null;
  const lower = String(typeName).toLowerCase();
  if (lower === 'jsonb' || lower === 'json') {
    return typeof val === 'string' ? val : JSON.stringify(val);
  }
  if (typeof val === 'object' && !Array.isArray(val) && !(val instanceof Date)) {
    return JSON.stringify(val);
  }
  return val;
}

export function createPgSupabaseCompat(pgPool) {
  if (!pgPool) return null;

  async function rpc(fnName, params = {}) {
    try {
      const meta = await getFunctionMetadata(pgPool, fnName);
      if (!meta) {
        return { data: null, error: { message: `Function public.${fnName} not found` } };
      }

      const bindings = [];
      const values = [];
      const safeParams = params && typeof params === 'object' ? params : {};

      meta.argNames.forEach((argName, idx) => {
        if (!argName || !(argName in safeParams)) return;
        const val = safeParams[argName];
        if (val === undefined) return;
        const typeName = meta.argTypeNames[idx] || 'text';
        values.push(encodeArgValue(val, typeName));
        bindings.push(`${safeIdent(argName)} => $${values.length}::${typeName}`);
      });

      const callSql = `public.${safeIdent(fnName)}(${bindings.join(', ')})`;
      if (meta.proretset) {
        const { rows } = await pgPool.query(`select * from ${callSql}`, values);
        return { data: rows, error: null };
      }
      const { rows } = await pgPool.query(`select ${callSql} as res`, values);
      return { data: rows[0]?.res ?? null, error: null };
    } catch (err) {
      return { data: null, error: { message: err?.message || 'RPC_FAILED' } };
    }
  }

  function parseSelectSpec(selectStr) {
    const raw = String(selectStr || '*').trim();
    const joinMatches = [];
    const stripped = raw.replace(
      /([a-zA-Z0-9_]+)\s*:\s*([a-zA-Z0-9_]+)\s*\(([^)]+)\)/g,
      (_, alias, relTable, relCols) => {
        joinMatches.push({
          alias: alias.trim(),
          relTable: relTable.trim(),
          relCols: relCols
            .split(',')
            .map((c) => c.trim())
            .filter(Boolean),
        });
        return '';
      }
    );
    const cols = stripped
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);
    return { cols: cols.length ? cols : ['*'], joins: joinMatches };
  }

  function from(tableName) {
    const cleanTable = safeIdent(tableName);
    const state = {
      mode: 'select',
      selectCols: '*',
      countExact: false,
      headOnly: false,
      filters: [],
      orders: [],
      limitVal: null,
      singleMaybe: false,
      insertRow: null,
    };

    const builder = {
      select(cols = '*', opts = {}) {
        state.mode = 'select';
        state.selectCols = cols;
        if (opts?.count === 'exact') state.countExact = true;
        if (opts?.head) state.headOnly = true;
        return builder;
      },
      insert(row) {
        state.mode = 'insert';
        state.insertRow = row;
        return builder;
      },
      eq(col, val) {
        state.filters.push({ op: '=', col, val });
        return builder;
      },
      lt(col, val) {
        state.filters.push({ op: '<', col, val });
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
        state.orders.push({ col, dir: ascending ? 'asc' : 'desc' });
        return builder;
      },
      limit(n) {
        const parsed = Number(n);
        if (Number.isFinite(parsed) && parsed > 0) state.limitVal = Math.floor(parsed);
        return builder;
      },
      maybeSingle() {
        state.singleMaybe = true;
        state.limitVal = 1;
        return builder;
      },
      async _exec() {
        try {
          if (state.mode === 'insert') {
            const row = state.insertRow || {};
            const keys = Object.keys(row).filter((k) => IDENT_RE.test(k));
            if (keys.length === 0) return { data: null, error: { message: 'EMPTY_INSERT' } };
            const colsSql = keys.map(safeIdent).join(', ');
            const vals = keys.map((k) => row[k]);
            const ph = keys.map((_, i) => `$${i + 1}`).join(', ');
            const { rows } = await pgPool.query(
              `insert into public.${cleanTable} (${colsSql}) values (${ph}) returning *`,
              vals
            );
            return { data: rows[0] || null, error: null };
          }

          const values = [];
          const whereParts = [];
          for (const f of state.filters) {
            if (f.op === 'in') {
              if (!f.val.length) {
                whereParts.push('false');
              } else {
                values.push(f.val);
                whereParts.push(`t.${safeIdent(f.col)} = any($${values.length})`);
              }
            } else if (f.op === 'ilike') {
              values.push(String(f.val));
              whereParts.push(`t.${safeIdent(f.col)} ilike $${values.length}`);
            } else if (f.op === 'or') {
              const clauses = f.expr.split(',').map((part) => {
                const segs = part.trim().split('.');
                if (segs.length < 3) return null;
                const col = segs[0].trim();
                const op = segs[1].trim();
                const val = segs.slice(2).join('.').trim();
                values.push(val);
                if (op === 'eq') return `t.${safeIdent(col)} = $${values.length}`;
                if (op === 'ilike') return `t.${safeIdent(col)} ilike $${values.length}`;
                return null;
              }).filter(Boolean);
              if (clauses.length) whereParts.push(`(${clauses.join(' or ')})`);
            } else {
              values.push(f.val);
              whereParts.push(`t.${safeIdent(f.col)} ${f.op} $${values.length}`);
            }
          }
          const whereSql = whereParts.length ? ` where ${whereParts.join(' and ')}` : '';

          if (state.countExact && state.headOnly) {
            const { rows } = await pgPool.query(
              `select count(*)::integer as cnt from public.${cleanTable} t${whereSql}`,
              values
            );
            return { data: null, count: rows[0]?.cnt || 0, error: null };
          }

          const { cols, joins } = parseSelectSpec(state.selectCols);
          const selectItems = cols.map((c) => (c === '*' ? 't.*' : `t.${safeIdent(c)}`));
          const joinSqls = [];
          const relConfig = TABLE_RELATIONS[tableName] || {};
          joins.forEach((j, idx) => {
            const rel = relConfig[j.relTable];
            if (!rel) return;
            const jAlias = `j${idx}`;
            joinSqls.push(
              `left join public.${safeIdent(j.relTable)} ${jAlias} on ${jAlias}.${safeIdent(rel.pk)} = t.${safeIdent(rel.fk)}`
            );
            const jsonPairs = j.relCols
              .map((rc) => `'${rc}', ${jAlias}.${safeIdent(rc)}`)
              .join(', ');
            selectItems.push(
              `case when ${jAlias}.${safeIdent(rel.pk)} is null then null else jsonb_build_object(${jsonPairs}) end as ${safeIdent(j.alias)}`
            );
          });

          const orderSql = state.orders.length
            ? ` order by ${state.orders.map((o) => `t.${safeIdent(o.col)} ${o.dir}`).join(', ')}`
            : '';
          const limitSql = state.limitVal ? ` limit ${state.limitVal}` : '';
          const sql = `select ${selectItems.join(', ')} from public.${cleanTable} t ${joinSqls.join(' ')}${whereSql}${orderSql}${limitSql}`;
          const { rows } = await pgPool.query(sql, values);

          if (state.singleMaybe) {
            return { data: rows[0] || null, error: null };
          }
          return { data: rows, error: null };
        } catch (err) {
          return { data: null, count: 0, error: { message: err?.message || 'QUERY_FAILED' } };
        }
      },
      then(resolve, reject) {
        return builder._exec().then(resolve, reject);
      },
    };
    return builder;
  }

  return { rpc, from };
}
