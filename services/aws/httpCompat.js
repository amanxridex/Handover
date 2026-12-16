export async function readJsonRequestBody(req, maxBytes = 256 * 1024) {
  if (req.method === 'GET' || req.method === 'HEAD') return {};
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new Error('PAYLOAD_TOO_LARGE');
    }
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Error('INVALID_JSON');
  }
}

export async function runApiHandler(handler, req, res, url) {
  const query = {};
  for (const [k, v] of url.searchParams.entries()) {
    query[k] = v;
  }
  req.query = query;

  if (req.method !== 'GET' && req.method !== 'HEAD' && req.body === undefined) {
    try {
      req.body = await readJsonRequestBody(req, 512 * 1024);
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'INVALID_BODY' }));
      return;
    }
  }

  let finished = false;
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (payload) => {
    if (finished || res.writableEnded) return res;
    finished = true;
    if (!res.getHeader('Content-Type')) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
    }
    res.end(JSON.stringify(payload));
    return res;
  };
  res.send = (payload) => {
    if (finished || res.writableEnded) return res;
    finished = true;
    if (Buffer.isBuffer(payload) || typeof payload === 'string') {
      res.end(payload);
    } else {
      if (!res.getHeader('Content-Type')) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
      }
      res.end(JSON.stringify(payload));
    }
    return res;
  };
  res.redirect = (statusOrUrl, maybeUrl) => {
    if (finished || res.writableEnded) return res;
    finished = true;
    const status = typeof statusOrUrl === 'number' ? statusOrUrl : 302;
    const target = typeof statusOrUrl === 'number' ? maybeUrl : statusOrUrl;
    res.writeHead(status, { Location: String(target || '/') });
    res.end();
    return res;
  };

  await handler(req, res);
  if (!finished && !res.writableEnded) {
    res.end();
  }
}
