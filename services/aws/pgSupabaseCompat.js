const IDENT_RE = /^[a-z_][a-z0-9_]{0,63}$/i;

const TABLE_RELATIONS = {
  posts: {
    profiles: { fk: 'author_id', pk: 'id' },
  },
  audio_rooms: {
    profiles: { fk: 'host_id', pk: 'id' },
  },
  brand_deals: {
    profiles: { fk: 'creator_profile_id', pk: 'id' },
  },
  post_comments: {
    profiles: { fk: 'author_id', pk: 'id' },
  },
  overs: {
    profiles: { fk: 'author_id', pk: 'id' },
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

function buildWhereClause(filters, values, tableAlias = 't') {
  const prefix = tableAlias ? `${tableAlias}.` : '';
  const whereParts = [];
  for (const f of filters) {
    if (f.op === 'in') {
      if (!Array.isArray(f.val) || f.val.length === 0) {
        whereParts.push('false');
      } else {
        values.push(f.val);
        whereParts.push(`${prefix}${safeIdent(f.col)} = any($${values.length})`);
      }
    } else if (f.op === 'is') {
      if (f.val === null) {
        whereParts.push(`${prefix}${safeIdent(f.col)} is null`);
      } else if (f.val === true || f.val === false) {
        whereParts.push(`${prefix}${safeIdent(f.col)} is ${f.val ? 'true' : 'false'}`);
      } else {
        values.push(f.val);
        whereParts.push(`${prefix}${safeIdent(f.col)} = $${values.length}`);
      }
    } else if (f.op === 'ilike') {
      values.push(String(f.val));
      whereParts.push(`${prefix}${safeIdent(f.col)} ilike $${values.length}`);
    } else if (f.op === 'or') {
      const clauses = String(f.expr || '')
        .split(',')
        .map((part) => {
          const segs = part.trim().split('.');
          if (segs.length < 3) return null;
          const col = segs[0].trim();
          const op = segs[1].trim();
          const val = segs.slice(2).join('.').trim();
          values.push(val);
          if (op === 'eq') return `${prefix}${safeIdent(col)} = $${values.length}`;
          if (op === 'neq') return `${prefix}${safeIdent(col)} <> $${values.length}`;
          if (op === 'ilike') return `${prefix}${safeIdent(col)} ilike $${values.length}`;
          return null;
        })
        .filter(Boolean);
      if (clauses.length) whereParts.push(`(${clauses.join(' or ')})`);
    } else if (['=', '<>', '<', '>', '<=', '>='].includes(f.op)) {
      values.push(f.val);
      whereParts.push(`${prefix}${safeIdent(f.col)} ${f.op} $${values.length}`);
    }
  }
  return whereParts.length ? ` where ${whereParts.join(' and ')}` : '';
}

function buildReturningSql(selectStr) {
  if (!selectStr) return '*';
  const { cols } = parseSelectSpec(selectStr);
  return cols.map((c) => (c === '*' ? '*' : safeIdent(c))).join(', ');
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

  function from(tableName) {
    const cleanTable = safeIdent(tableName);
    const state = {
      mode: 'select',
      selectCols: '*',
      returnSelect: null,
      countExact: false,
      headOnly: false,
      filters: [],
      orders: [],
      limitVal: null,
      offsetVal: null,
      singleMaybe: false,
      singleRequired: false,
      insertRows: null,
      updatePatch: null,
      upsertOnConflict: '',
    };

    const builder = {
      select(cols = '*', opts = {}) {
        if (state.mode === 'insert' || state.mode === 'update' || state.mode === 'upsert' || state.mode === 'delete') {
          state.returnSelect = cols;
        } else {
          state.mode = 'select';
          state.selectCols = cols;
          if (opts?.count === 'exact') state.countExact = true;
          if (opts?.head) state.headOnly = true;
        }
        return builder;
      },
      insert(rowsOrRow) {
        state.mode = 'insert';
        state.insertRows = rowsOrRow;
        return builder;
      },
      update(patch) {
        state.mode = 'update';
        state.updatePatch = patch && typeof patch === 'object' ? patch : {};
        return builder;
      },
      upsert(rowsOrRow, opts = {}) {
        state.mode = 'upsert';
        state.insertRows = rowsOrRow;
        state.upsertOnConflict = String(opts?.onConflict || '').trim();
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
        state.orders.push({ col, dir: ascending ? 'asc' : 'desc' });
        return builder;
      },
      limit(n) {
        const parsed = Number(n);
        if (Number.isFinite(parsed) && parsed > 0) state.limitVal = Math.floor(parsed);
        return builder;
      },
      range(fromIdx, toIdx) {
        const start = Math.max(0, Number(fromIdx) || 0);
        const end = Math.max(start, Number(toIdx) || start);
        state.offsetVal = start;
        state.limitVal = end - start + 1;
        return builder;
      },
      maybeSingle() {
        state.singleMaybe = true;
        if (state.mode === 'select') state.limitVal = 1;
        return builder;
      },
      single() {
        state.singleRequired = true;
        if (state.mode === 'select') state.limitVal = 1;
        return builder;
      },
      async _exec() {
        try {
          if (state.mode === 'insert' || state.mode === 'upsert') {
            const rawList = Array.isArray(state.insertRows)
              ? state.insertRows
              : state.insertRows
                ? [state.insertRows]
                : [];
            if (rawList.length === 0) return { data: null, error: { message: 'EMPTY_INSERT' } };
            const keys = Array.from(
              new Set(rawList.flatMap((r) => Object.keys(r || {}).filter((k) => IDENT_RE.test(k))))
            );
            if (keys.length === 0) return { data: null, error: { message: 'EMPTY_INSERT' } };

            const colsSql = keys.map(safeIdent).join(', ');
            const vals = [];
            const rowTuples = rawList.map((row) => {
              const ph = keys.map((k) => {
                vals.push(row[k] === undefined ? null : row[k]);
                return `$${vals.length}`;
              });
              return `(${ph.join(', ')})`;
            });

            let conflictSql = '';
            if (state.mode === 'upsert' && state.upsertOnConflict) {
              const conflictCols = state.upsertOnConflict
                .split(',')
                .map((c) => c.trim())
                .filter((c) => IDENT_RE.test(c));
              if (conflictCols.length > 0) {
                const conflictSet = new Set(conflictCols);
                const updateCols = keys.filter((k) => !conflictSet.has(k));
                const conflictTarget = conflictCols.map(safeIdent).join(', ');
                if (updateCols.length > 0) {
                  const assignments = updateCols
                    .map((k) => `${safeIdent(k)} = excluded.${safeIdent(k)}`)
                    .join(', ');
                  conflictSql = ` on conflict (${conflictTarget}) do update set ${assignments}`;
                } else {
                  conflictSql = ` on conflict (${conflictTarget}) do nothing`;
                }
              }
            }

            const retSql = state.returnSelect ? ` returning ${buildReturningSql(state.returnSelect)}` : ' returning *';
            const { rows } = await pgPool.query(
              `insert into public.${cleanTable} (${colsSql}) values ${rowTuples.join(', ')}${conflictSql}${retSql}`,
              vals
            );
            if (state.singleRequired) {
              return rows[0] ? { data: rows[0], error: null } : { data: null, error: { message: 'NOT_FOUND' } };
            }
            if (state.singleMaybe) {
              return { data: rows[0] || null, error: null };
            }
            if (state.returnSelect) {
              return { data: rows, error: null };
            }
            return { data: Array.isArray(state.insertRows) ? rows : rows[0] || null, error: null };
          }

          if (state.mode === 'update') {
            const patch = state.updatePatch || {};
            const keys = Object.keys(patch).filter((k) => IDENT_RE.test(k));
            if (keys.length === 0) return { data: null, error: { message: 'EMPTY_UPDATE' } };
            if (state.filters.length === 0) return { data: null, error: { message: 'UPDATE_REQUIRES_FILTER' } };

            const vals = [];
            const setSql = keys
              .map((k) => {
                vals.push(patch[k] === undefined ? null : patch[k]);
                return `${safeIdent(k)} = $${vals.length}`;
              })
              .join(', ');
            const whereSql = buildWhereClause(state.filters, vals, 't');
            const retSql = state.returnSelect ? ` returning ${buildReturningSql(state.returnSelect)}` : '';
            const { rows } = await pgPool.query(
              `update public.${cleanTable} t set ${setSql}${whereSql}${retSql}`,
              vals
            );
            if (state.singleRequired) {
              return rows[0] ? { data: rows[0], error: null } : { data: null, error: { message: 'NOT_FOUND' } };
            }
            if (state.singleMaybe) {
              return { data: rows[0] || null, error: null };
            }
            return { data: state.returnSelect ? rows : null, error: null };
          }

          if (state.mode === 'delete') {
            if (state.filters.length === 0) return { data: null, error: { message: 'DELETE_REQUIRES_FILTER' } };
            const vals = [];
            const whereSql = buildWhereClause(state.filters, vals, 't');
            const retSql = state.returnSelect ? ` returning ${buildReturningSql(state.returnSelect)}` : '';
            const { rows } = await pgPool.query(
              `delete from public.${cleanTable} t${whereSql}${retSql}`,
              vals
            );
            return { data: state.returnSelect ? rows : null, error: null };
          }

          const values = [];
          const whereSql = buildWhereClause(state.filters, values, 't');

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
          const offsetSql = state.offsetVal !== null ? ` offset ${state.offsetVal}` : '';
          const sql = `select ${selectItems.join(', ')} from public.${cleanTable} t ${joinSqls.join(' ')}${whereSql}${orderSql}${limitSql}${offsetSql}`;
          const { rows } = await pgPool.query(sql, values);

          if (state.singleRequired) {
            return rows[0] ? { data: rows[0], error: null } : { data: null, error: { message: 'NOT_FOUND' } };
          }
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
