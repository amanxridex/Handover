import { getServerSupabase, respondWithRedisCache } from './_lib/redisCache.js';

export const ECONOMY_CATALOG_REDIS_KEY = 'handover:economy:catalog:v1';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
  }

  const supabase = getServerSupabase();
  if (!supabase) {
    return res.status(503).json({ ok: false, error: 'DB_UNAVAILABLE' });
  }

  return await respondWithRedisCache(req, res, {
    key: ECONOMY_CATALOG_REDIS_KEY,
    ttlSeconds: 300,
    cacheControl: 'public, max-age=15, stale-while-revalidate=60',
    loader: async () => {
      const [giftsRes, framesRes, packsRes] = await Promise.all([
        supabase
          .from('room_gift_catalog')
          .select('*')
          .eq('is_active', true)
          .order('sort_order', { ascending: true }),
        supabase
          .from('avatar_frame_catalog')
          .select('*')
          .eq('is_active', true)
          .order('sort_order', { ascending: true }),
        supabase
          .from('diamond_topup_pack_catalog')
          .select('*')
          .eq('is_active', true)
          .order('sort_order', { ascending: true }),
      ]);

      return {
        gifts: (giftsRes.data || []).map((g) => ({
          id: g.id,
          label: g.label,
          emoji: g.emoji || '🎁',
          pack: g.pack || 'romance',
          cost: Number(g.cost) || 10,
          tier: g.tier || 'big-love',
          isBigGift: Boolean(g.is_big_gift),
          glowColor: g.glow_color || '#ff4d8d',
          glowSecondary: g.glow_secondary || '#fde047',
          headline: g.headline || '',
          particleGlyphs: Array.isArray(g.particle_glyphs) ? g.particle_glyphs : ['✨', '💎'],
          url: g.image_url,
          sortOrder: Number(g.sort_order) || 100,
        })),
        frames: (framesRes.data || []).map((f) => ({
          id: f.id,
          name: f.name,
          tier: f.tier || 'EPIC',
          priceDiamonds: Number(f.price_diamonds) || 6000,
          tagline: f.tagline || '',
          colors: Array.isArray(f.colors) ? f.colors : ['#38bdf8', '#c084fc', '#f472b6'],
          crestSticker: f.crest_sticker || '',
          sortOrder: Number(f.sort_order) || 100,
        })),
        topupPacks: (packsRes.data || []).map((p) => {
          const amountPaise = Number(p.amount_paise) || 4900;
          return {
            id: p.id,
            title: p.title,
            badge: p.badge || '',
            diamonds: Number(p.diamonds) || 500,
            baseDiamonds: Number(p.base_diamonds) || Number(p.diamonds) || 500,
            bonusDiamonds: Number(p.bonus_diamonds) || 0,
            amountPaise,
            priceInr: Math.round(amountPaise / 100),
            currency: p.currency || 'inr',
            stickerUrl: p.sticker_url || '/stickers/gem.webp',
            accent: p.accent || '#2563eb',
            subtitle: p.subtitle || '',
            sortOrder: Number(p.sort_order) || 100,
          };
        }),
      };
    },
  });
}
