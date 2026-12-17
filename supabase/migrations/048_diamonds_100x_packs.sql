-- Migration 048: 100x all diamond top-up pack quantities (₹49 = 50,000 diamonds)

update public.diamond_topup_pack_catalog
set diamonds = 50000, base_diamonds = 50000, bonus_diamonds = 0, subtitle = 'Quick sticker boost', updated_at = now()
where id = 'starter_crate';

update public.diamond_topup_pack_catalog
set diamonds = 120000, base_diamonds = 100000, bonus_diamonds = 20000, subtitle = '100K + 20K bonus 💎', updated_at = now()
where id = 'spark_crate';

update public.diamond_topup_pack_catalog
set diamonds = 350000, base_diamonds = 280000, bonus_diamonds = 70000, subtitle = '280K + 70K bonus 💎', updated_at = now()
where id = 'royal_crate';

update public.diamond_topup_pack_catalog
set diamonds = 800000, base_diamonds = 620000, bonus_diamonds = 180000, subtitle = '620K + 180K bonus 💎', updated_at = now()
where id = 'mega_crate';

update public.diamond_topup_pack_catalog
set diamonds = 1800000, base_diamonds = 1350000, bonus_diamonds = 450000, subtitle = '1.35M + 450K bonus 💎', updated_at = now()
where id = 'dragon_crate';

update public.diamond_topup_pack_catalog
set diamonds = 5000000, base_diamonds = 3500000, bonus_diamonds = 1500000, subtitle = '3.5M + 1.5M bonus 💎', updated_at = now()
where id = 'titan_crate';
