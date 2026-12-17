import crypto from 'node:crypto';

const DEFAULT_ACCOUNT_ID = '80eae02ccdffdba0645a8d8563eff590';
const DEFAULT_BUCKET = 'overs';
const DEFAULT_PUBLIC_URL = 'https://pub-70f5d0476f4f46e181bc0b1cbc880e44.r2.dev';

function hmac(key, data, encoding) {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest(encoding);
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data, 'utf8').digest('hex');
}

export function createPresignedPutUrl({
  accountId,
  bucket,
  key,
  accessKeyId,
  secretAccessKey,
  expiresIn = 300,
}) {
  const host = `${accountId}.r2.cloudflarestorage.com`;
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const credentialScope = `${dateStamp}/auto/s3/aws4_request`;

  const queryParams = new URLSearchParams({
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${accessKeyId}/${credentialScope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expiresIn),
    'X-Amz-SignedHeaders': 'host',
  });
  queryParams.sort();

  const canonicalUri = `/${bucket}/${key
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/')}`;
  const canonicalQuery = queryParams.toString().replace(/\+/g, '%20');
  const canonicalHeaders = `host:${host}\n`;
  const canonicalRequest = [
    'PUT',
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmac(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, 'auto');
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = hmac(kSigning, stringToSign, 'hex');

  return `https://${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
  }

  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  if (!accessKeyId || !secretAccessKey) {
    return res.status(503).json({
      ok: false,
      error: 'R2_CREDENTIALS_MISSING',
    });
  }

  try {
    const body = typeof req.body === 'object' && req.body ? req.body : {};
    const rawName = String(body.fileName || 'over.mp4');
    const ext = (rawName.split('.').pop() || 'mp4')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '') || 'mp4';
    const safeActor =
      String(body.actorId || 'creator').replace(/[^a-zA-Z0-9_-]/g, '') ||
      'creator';
    const key = `${safeActor}/${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;

    const accountId = process.env.R2_ACCOUNT_ID || DEFAULT_ACCOUNT_ID;
    const bucket = process.env.R2_BUCKET || DEFAULT_BUCKET;
    const publicBase = (
      process.env.R2_PUBLIC_URL || DEFAULT_PUBLIC_URL
    ).replace(/\/+$/, '');

    const uploadUrl = createPresignedPutUrl({
      accountId,
      bucket,
      key,
      accessKeyId,
      secretAccessKey,
    });

    return res.status(200).json({
      ok: true,
      key,
      uploadUrl,
      publicUrl: `${publicBase}/${key}`,
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err?.message || 'PRESIGN_FAILED',
    });
  }
}

export async function uploadBufferToR2IfConfigured({
  buffer,
  contentType = 'application/octet-stream',
  actorId = 'creator',
  ext = 'mp4',
}) {
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  if (!accessKeyId || !secretAccessKey || !buffer?.length) {
    return null;
  }

  const safeExt = String(ext || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp4';
  const safeActor = String(actorId || 'creator').replace(/[^a-zA-Z0-9_-]/g, '') || 'creator';
  const key = `${safeActor}/${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${safeExt}`;
  const accountId = process.env.R2_ACCOUNT_ID || DEFAULT_ACCOUNT_ID;
  const bucket = process.env.R2_BUCKET || DEFAULT_BUCKET;
  const publicBase = (process.env.R2_PUBLIC_URL || DEFAULT_PUBLIC_URL).replace(/\/+$/, '');

  const uploadUrl = createPresignedPutUrl({
    accountId,
    bucket,
    key,
    accessKeyId,
    secretAccessKey,
  });

  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': contentType || 'application/octet-stream',
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
    body: buffer,
  });
  if (!putRes.ok) {
    throw new Error(`R2_PUT_FAILED_${putRes.status}`);
  }
  return {
    ok: true,
    key,
    publicUrl: `${publicBase}/${key}`,
    persisted: true,
  };
}
