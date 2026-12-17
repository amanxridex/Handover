import { redisDeleteKeys } from './_lib/redisCache.js';

const TAG_MAP = {
  feed: ['handover:feed:posts:v3', 'handover:feed:posts:v2', 'handover:feed:posts:v1'],
  overs: [
    'handover:overs:feed:v2',
    'handover:overs:feed:v2:12',
    'handover:overs:feed:v2:15',
    'handover:overs:feed:v2:20',
    'handover:overs:feed:v1',
    'handover:overs:feed:v1:12',
    'handover:overs:feed:v1:15',
    'handover:overs:feed:v1:20',
  ],
  deals: ['handover:deals:active:v1'],
  founders: ['handover:founders:directory:v2', 'handover:founders:directory:v1'],
  creators: ['handover:creators:directory:v1'],
  rooms: ['handover:rooms:public:v1'],
};

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
  }

  try {
    const body = typeof req.body === 'object' && req.body ? req.body : {};
    const tags = Array.isArray(body.tags) ? body.tags : [];
    const keysToDelete = [];

    for (const tag of tags) {
      if (TAG_MAP[tag]) {
        keysToDelete.push(...TAG_MAP[tag]);
      } else if (typeof tag === 'string' && tag.startsWith('profile:')) {
        const suffix = tag.slice('profile:'.length).trim().toLowerCase();
        if (suffix) {
          keysToDelete.push(
            `handover:profile:overview:v3:${suffix}`,
            `handover:profile:overview:v2:${suffix}`,
            `handover:profile:overview:v1:${suffix}`,
            `handover:profile:public:v2:${suffix}`,
            `handover:profile:public:v1:${suffix}`,
            `handover:media:avatar:${suffix}`,
            `handover:media:logo:${suffix}`,
            `handover:media:founder:${suffix}`
          );
        }
      } else if (typeof tag === 'string' && tag.startsWith('comments:')) {
        const postKey = tag.slice('comments:'.length).trim();
        if (postKey) {
          keysToDelete.push(`handover:comments:v1:${postKey}`);
        }
      } else if (typeof tag === 'string' && tag.startsWith('chat:')) {
        const [a, b] = tag.slice('chat:'.length).split(':').map((s) => s.trim()).filter(Boolean);
        if (a && b) {
          const sorted = [a, b].sort();
          keysToDelete.push(
            `handover:dm:threads:v1:${a}`,
            `handover:dm:threads:v1:${b}`,
            `handover:dm:thread:v1:${sorted[0]}:${sorted[1]}`
          );
        }
      }
    }

    if (keysToDelete.length > 0) {
      await redisDeleteKeys(keysToDelete);
    }

    return res.status(200).json({ ok: true, deleted: keysToDelete.length });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err?.message || 'ERROR' });
  }
}
