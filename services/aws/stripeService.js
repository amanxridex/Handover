import crypto from 'node:crypto';

export const STRIPE_TOPUP_PACKS_INR = [
  {
    id: 'starter_crate',
    title: 'Starter Loot Crate',
    diamonds: 50000,
    baseDiamonds: 50000,
    bonusDiamonds: 0,
    amountPaise: 4900,
    currency: 'inr',
  },
  {
    id: 'spark_crate',
    title: 'Spark Loot Box',
    diamonds: 120000,
    baseDiamonds: 100000,
    bonusDiamonds: 20000,
    amountPaise: 9900,
    currency: 'inr',
  },
  {
    id: 'royal_crate',
    title: 'Royal Treasure Chest',
    diamonds: 350000,
    baseDiamonds: 280000,
    bonusDiamonds: 70000,
    amountPaise: 24900,
    currency: 'inr',
  },
  {
    id: 'mega_crate',
    title: 'Mega Vault Crate',
    diamonds: 800000,
    baseDiamonds: 620000,
    bonusDiamonds: 180000,
    amountPaise: 49900,
    currency: 'inr',
  },
  {
    id: 'dragon_crate',
    title: 'Dragon Hoard Chest',
    diamonds: 1800000,
    baseDiamonds: 1350000,
    bonusDiamonds: 450000,
    amountPaise: 99900,
    currency: 'inr',
  },
  {
    id: 'titan_crate',
    title: 'Handover Titan Vault',
    diamonds: 5000000,
    baseDiamonds: 3500000,
    bonusDiamonds: 1500000,
    amountPaise: 249900,
    currency: 'inr',
  },
];

export const STRIPE_VIP_TIERS_INR = Array.from({ length: 12 }, (_, idx) => {
  const level = idx + 1;
  const priceInr = 2000 * Math.pow(2, idx);
  return {
    id: `vip_${level}`,
    level,
    title: `VIP ${level}`,
    diamonds: 0,
    baseDiamonds: 0,
    bonusDiamonds: 0,
    amountPaise: priceInr * 100,
    priceInr,
    currency: 'inr',
    isVipTier: true,
  };
});

const ALLOWED_RETURN_ORIGINS = new Set([
  'https://handover.playstax.xyz',
  'https://rtc.playstax.xyz',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

export function getStripePackById(packId) {
  const clean = String(packId || '').trim().toLowerCase();
  return (
    STRIPE_TOPUP_PACKS_INR.find((p) => p.id === clean) ||
    STRIPE_VIP_TIERS_INR.find((v) => v.id === clean) ||
    null
  );
}

export function getStripeEnvConfig() {
  const secretKey = String(process.env.STRIPE_SECRET_KEY || '').trim();
  const publishableKey = String(process.env.STRIPE_PUBLISHABLE_KEY || '').trim();
  const webhookSecret = String(process.env.STRIPE_WEBHOOK_SECRET || '').trim();
  const publicOrigin = String(
    process.env.STRIPE_PUBLIC_ORIGIN || 'https://handover.playstax.xyz'
  )
    .trim()
    .replace(/\/+$/, '');
  const mode = secretKey.startsWith('sk_live_')
    ? 'live'
    : secretKey.startsWith('sk_test_') || secretKey.startsWith('rk_test_')
      ? 'test'
      : secretKey
        ? 'custom'
        : 'unconfigured';

  return {
    configured: Boolean(secretKey),
    webhookConfigured: Boolean(webhookSecret),
    mode,
    secretKey,
    publishableKey,
    webhookSecret,
    publicOrigin: ALLOWED_RETURN_ORIGINS.has(publicOrigin)
      ? publicOrigin
      : 'https://handover.playstax.xyz',
    currency: 'inr',
  };
}

export function getPublicStripeConfig() {
  const cfg = getStripeEnvConfig();
  return {
    ok: true,
    configured: cfg.configured,
    webhookConfigured: cfg.webhookConfigured,
    mode: cfg.mode,
    publishableKey: cfg.publishableKey,
    currency: 'inr',
    packs: STRIPE_TOPUP_PACKS_INR,
    vipTiers: STRIPE_VIP_TIERS_INR,
  };
}

export function resolveSafeReturnOrigin(candidateOrigin, fallbackOrigin) {
  const clean = String(candidateOrigin || '').trim().replace(/\/+$/, '');
  if (ALLOWED_RETURN_ORIGINS.has(clean)) return clean;
  return fallbackOrigin || 'https://handover.playstax.xyz';
}

export function verifyStripeWebhookSignature(
  rawBodyBuffer,
  signatureHeader,
  webhookSecret,
  toleranceSeconds = 300,
  nowUnixSeconds = Math.floor(Date.now() / 1000)
) {
  if (!webhookSecret) {
    return { ok: false, error: 'STRIPE_WEBHOOK_NOT_CONFIGURED' };
  }
  const headerStr = String(signatureHeader || '').trim();
  if (!headerStr) {
    return { ok: false, error: 'MISSING_STRIPE_SIGNATURE' };
  }

  let timestamp = 0;
  const signatures = [];
  for (const part of headerStr.split(',')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key === 't') {
      const parsed = Number(val);
      if (Number.isFinite(parsed)) timestamp = Math.floor(parsed);
    } else if (key === 'v1' && val) {
      signatures.push(val);
    }
  }

  if (!timestamp || signatures.length === 0) {
    return { ok: false, error: 'MALFORMED_STRIPE_SIGNATURE' };
  }

  if (Math.abs(nowUnixSeconds - timestamp) > toleranceSeconds) {
    return { ok: false, error: 'EXPIRED_STRIPE_SIGNATURE' };
  }

  const rawText = Buffer.isBuffer(rawBodyBuffer)
    ? rawBodyBuffer.toString('utf8')
    : String(rawBodyBuffer || '');
  const expectedHex = crypto
    .createHmac('sha256', webhookSecret)
    .update(`${timestamp}.${rawText}`, 'utf8')
    .digest('hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');

  for (const sig of signatures) {
    if (sig.length !== expectedHex.length) continue;
    try {
      const actualBuf = Buffer.from(sig, 'hex');
      if (
        actualBuf.length === expectedBuf.length &&
        crypto.timingSafeEqual(actualBuf, expectedBuf)
      ) {
        return { ok: true, timestamp };
      }
    } catch {
      // Ignore malformed hex entry
    }
  }

  return { ok: false, error: 'INVALID_STRIPE_SIGNATURE' };
}

async function stripeApiRequest(endpointPath, { method = 'POST', secretKey, formBody = null, idempotencyKey = '' } = {}) {
  const headers = {
    Authorization: `Bearer ${secretKey}`,
  };
  if (idempotencyKey) {
    headers['Idempotency-Key'] = idempotencyKey;
  }
  const init = { method, headers };
  if (method !== 'GET' && formBody) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    init.body = formBody.toString();
  }
  const response = await fetch(`https://api.stripe.com/v1${endpointPath}`, init);
  const json = await response.json().catch(() => null);
  return { ok: response.ok, status: response.status, json };
}

async function fulfillOrderInTx(pgPool, { orderId = null, sessionId = null, paymentIntentId = null }) {
  const client = await pgPool.connect();
  try {
    await client.query('BEGIN');
    await client.query("select set_config('handover.stripe_server', '1', true)");
    const { rows } = await client.query(
      'select public.fulfill_diamond_topup_order($1, $2, $3) as res',
      [orderId, sessionId, paymentIntentId]
    );
    await client.query('COMMIT');
    return rows[0]?.res || { ok: false, error: 'FULFILL_EMPTY_RESULT' };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function createStripeCheckoutOrder({ pgPool, profileId, packId, returnOrigin }) {
  if (!pgPool) {
    return { status: 503, body: { ok: false, error: 'DB_UNAVAILABLE' } };
  }
  if (!profileId) {
    return { status: 401, body: { ok: false, error: 'UNAUTHORIZED' } };
  }

  let pack = null;
  try {
    const cleanPackId = String(packId || '').trim().toLowerCase();
    const { rows: dbPackRows } = await pgPool.query(
      `SELECT id, title, diamonds, base_diamonds, bonus_diamonds, amount_paise, currency
       FROM public.diamond_topup_pack_catalog
       WHERE id = $1 AND is_active = true
       LIMIT 1`,
      [cleanPackId]
    );
    if (dbPackRows[0]) {
      const row = dbPackRows[0];
      pack = {
        id: row.id,
        title: row.title,
        diamonds: Number(row.diamonds) || 500,
        baseDiamonds: Number(row.base_diamonds) || Number(row.diamonds) || 500,
        bonusDiamonds: Number(row.bonus_diamonds) || 0,
        amountPaise: Number(row.amount_paise) || 4900,
        currency: row.currency || 'inr',
      };
    }
  } catch {
    // Fallback to static pack catalog if migration 035 is not yet applied
  }
  if (!pack) {
    pack = getStripePackById(packId);
  }
  if (!pack) {
    return { status: 400, body: { ok: false, error: 'INVALID_TOPUP_PACK' } };
  }

  const cfg = getStripeEnvConfig();
  if (!cfg.configured) {
    return {
      status: 503,
      body: {
        ok: false,
        error: 'STRIPE_NOT_CONFIGURED',
        configured: false,
        message:
          'Stripe account connection is wired. Add STRIPE_SECRET_KEY in AWS Lightsail .env.lightsail to activate INR payments.',
      },
    };
  }

  const safeOrigin = resolveSafeReturnOrigin(returnOrigin, cfg.publicOrigin);

  const insertResult = await pgPool.query(
    `insert into public.diamond_topup_orders (
       profile_id, pack_id, diamonds_amount, bonus_diamonds, amount_paise, currency, provider, status
     ) values ($1, $2, $3, $4, $5, 'inr', 'stripe', 'pending')
     returning id`,
    [profileId, pack.id, pack.diamonds, pack.bonusDiamonds, pack.amountPaise]
  );
  const orderId = insertResult.rows[0]?.id;

  const form = new URLSearchParams();
  form.set('mode', 'payment');
  form.set('client_reference_id', orderId);
  form.set(
    'success_url',
    `${safeOrigin}/shop?stripe_status=success&session_id={CHECKOUT_SESSION_ID}`
  );
  form.set(
    'cancel_url',
    `${safeOrigin}/shop?stripe_status=cancelled&order_id=${encodeURIComponent(orderId)}`
  );
  form.set('line_items[0][price_data][currency]', 'inr');
  form.set('line_items[0][price_data][unit_amount]', String(pack.amountPaise));
  if (pack.isVipTier) {
    form.set(
      'line_items[0][price_data][product_data][name]',
      `Handover ${pack.title} Membership`
    );
    form.set(
      'line_items[0][price_data][product_data][description]',
      `Instant upgrade to ${pack.title} profile tier, crest & VIP perks on Handover`
    );
  } else {
    form.set(
      'line_items[0][price_data][product_data][name]',
      `${pack.diamonds.toLocaleString('en-IN')} Handover Diamonds (${pack.title})`
    );
    form.set(
      'line_items[0][price_data][product_data][description]',
      `Instant credit of ${pack.diamonds.toLocaleString('en-IN')} Diamonds for Handover Rooms & Stickers`
    );
  }
  form.set('line_items[0][quantity]', '1');
  form.set('metadata[order_id]', orderId);
  form.set('metadata[profile_id]', profileId);
  form.set('metadata[pack_id]', pack.id);
  form.set('metadata[diamonds_amount]', String(pack.diamonds));

  const stripeRes = await stripeApiRequest('/checkout/sessions', {
    method: 'POST',
    secretKey: cfg.secretKey,
    formBody: form,
    idempotencyKey: `handover_checkout_${orderId}`,
  });

  if (!stripeRes.ok || !stripeRes.json?.id || !stripeRes.json?.url) {
    await pgPool
      .query(
        `update public.diamond_topup_orders set status = 'failed', updated_at = now() where id = $1`,
        [orderId]
      )
      .catch(() => {});
    return {
      status: 502,
      body: {
        ok: false,
        error: stripeRes.json?.error?.message || 'STRIPE_SESSION_CREATE_FAILED',
      },
    };
  }

  await pgPool.query(
    `update public.diamond_topup_orders
     set stripe_session_id = $1, updated_at = now()
     where id = $2`,
    [stripeRes.json.id, orderId]
  );

  return {
    status: 200,
    body: {
      ok: true,
      orderId,
      sessionId: stripeRes.json.id,
      checkoutUrl: stripeRes.json.url,
      currency: 'inr',
      amountPaise: pack.amountPaise,
      diamonds: pack.diamonds,
    },
  };
}

export async function verifyAndFulfillStripeSession({ pgPool, profileId, sessionId }) {
  if (!pgPool) {
    return { status: 503, body: { ok: false, error: 'DB_UNAVAILABLE' } };
  }
  if (!profileId) {
    return { status: 401, body: { ok: false, error: 'UNAUTHORIZED' } };
  }
  const cleanSessionId = String(sessionId || '').trim();
  if (!cleanSessionId || !cleanSessionId.startsWith('cs_')) {
    return { status: 400, body: { ok: false, error: 'INVALID_SESSION_ID' } };
  }

  const orderQuery = await pgPool.query(
    `select id, profile_id, pack_id, diamonds_amount, amount_paise, currency, status
     from public.diamond_topup_orders
     where stripe_session_id = $1
     limit 1`,
    [cleanSessionId]
  );
  const existingOrder = orderQuery.rows[0];
  if (!existingOrder) {
    return { status: 404, body: { ok: false, error: 'ORDER_NOT_FOUND' } };
  }
  if (existingOrder.profile_id !== profileId) {
    return { status: 403, body: { ok: false, error: 'FORBIDDEN' } };
  }
  if (existingOrder.status === 'paid') {
    const fulfilled = await fulfillOrderInTx(pgPool, {
      orderId: existingOrder.id,
      sessionId: cleanSessionId,
    });
    return { status: 200, body: fulfilled };
  }

  const cfg = getStripeEnvConfig();
  if (!cfg.configured) {
    return {
      status: 503,
      body: { ok: false, error: 'STRIPE_NOT_CONFIGURED', configured: false },
    };
  }

  const stripeRes = await stripeApiRequest(
    `/checkout/sessions/${encodeURIComponent(cleanSessionId)}`,
    { method: 'GET', secretKey: cfg.secretKey }
  );

  if (!stripeRes.ok || !stripeRes.json) {
    return {
      status: 502,
      body: {
        ok: false,
        error: stripeRes.json?.error?.message || 'STRIPE_VERIFY_FAILED',
      },
    };
  }

  const session = stripeRes.json;
  if (session.payment_status !== 'paid') {
    return {
      status: 200,
      body: {
        ok: false,
        pending: true,
        paymentStatus: session.payment_status || 'unpaid',
        orderId: existingOrder.id,
      },
    };
  }

  const paidCurrency = String(session.currency || '').toLowerCase();
  const paidAmount = Number(session.amount_total);
  if (paidCurrency !== 'inr' || paidAmount !== Number(existingOrder.amount_paise)) {
    return {
      status: 400,
      body: { ok: false, error: 'PAYMENT_AMOUNT_MISMATCH' },
    };
  }

  const pi =
    typeof session.payment_intent === 'string'
      ? session.payment_intent
      : session.payment_intent?.id || null;

  const fulfilled = await fulfillOrderInTx(pgPool, {
    orderId: existingOrder.id,
    sessionId: cleanSessionId,
    paymentIntentId: pi,
  });

  return { status: 200, body: fulfilled };
}

export async function handleStripeWebhookEvent({ pgPool, rawBodyBuffer, signatureHeader }) {
  if (!pgPool) {
    return { status: 503, body: { ok: false, error: 'DB_UNAVAILABLE' } };
  }
  const cfg = getStripeEnvConfig();
  const sigCheck = verifyStripeWebhookSignature(
    rawBodyBuffer,
    signatureHeader,
    cfg.webhookSecret
  );
  if (!sigCheck.ok) {
    const statusCode = sigCheck.error === 'STRIPE_WEBHOOK_NOT_CONFIGURED' ? 503 : 400;
    return { status: statusCode, body: { ok: false, error: sigCheck.error } };
  }

  let event = null;
  try {
    event = JSON.parse(rawBodyBuffer.toString('utf8'));
  } catch {
    return { status: 400, body: { ok: false, error: 'INVALID_WEBHOOK_JSON' } };
  }

  const eventType = String(event?.type || '');
  const session = event?.data?.object;

  if (
    (eventType === 'checkout.session.completed' ||
      eventType === 'checkout.session.async_payment_succeeded') &&
    session?.payment_status === 'paid' &&
    String(session?.currency || '').toLowerCase() === 'inr'
  ) {
    const orderId = session?.metadata?.order_id || session?.client_reference_id || null;
    const pi =
      typeof session.payment_intent === 'string'
        ? session.payment_intent
        : session.payment_intent?.id || null;
    const res = await fulfillOrderInTx(pgPool, {
      orderId,
      sessionId: session.id || null,
      paymentIntentId: pi,
    });
    return { status: 200, body: { received: true, fulfilled: res } };
  }

  if (
    eventType === 'checkout.session.expired' ||
    eventType === 'checkout.session.async_payment_failed'
  ) {
    const nextStatus = eventType === 'checkout.session.expired' ? 'expired' : 'failed';
    const orderId = session?.metadata?.order_id || session?.client_reference_id || null;
    if (orderId || session?.id) {
      await pgPool
        .query(
          `update public.diamond_topup_orders
           set status = $1, updated_at = now()
           where status = 'pending' and (id = $2 or stripe_session_id = $3)`,
          [nextStatus, orderId, session?.id || null]
        )
        .catch(() => {});
    }
  }

  return { status: 200, body: { received: true } };
}
