-- 042_180_tags_protocol.sql
-- 180 Handover Profile Tags:
--   - Auto-earnable tags expire after 7 days; re-meeting the requirement renews for another 7 days from today
--   - Official-only tags (Staff, Agencies, Ambassador, etc.) can ONLY be granted by Admin via /rajpanel

create table if not exists public.tag_catalog (
  id text primary key,
  slug text not null,
  name text not null,
  category text not null,
  svg_url text not null,
  is_official_only boolean not null default false,
  req_type text not null default 'official',
  req_threshold bigint not null default 0,
  req_label text not null default '',
  sort_order integer not null default 100
);

create table if not exists public.user_tags (
  user_id uuid not null references public.profiles(id) on delete cascade,
  tag_id text not null references public.tag_catalog(id) on delete cascade,
  is_official_grant boolean not null default false,
  granted_by text not null default 'system',
  last_qualified_at timestamptz not null default now(),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (user_id, tag_id)
);

create index if not exists idx_user_tags_active
  on public.user_tags (user_id, expires_at);

insert into public.tag_catalog (
  id, slug, name, category, svg_url, is_official_only, req_type, req_threshold, req_label, sort_order
) values
  ('agencies__agency-champion', 'agency-champion', 'Agency Champion', 'Agencies', '/tags/Agencies/agency-champion.svg', true, 'official', 0, 'Official Badge · Granted by Admin', 10),
  ('agencies__agency-director', 'agency-director', 'Agency Director', 'Agencies', '/tags/Agencies/agency-director.svg', true, 'official', 0, 'Official Badge · Granted by Admin', 20),
  ('agencies__agency-owner', 'agency-owner', 'Agency Owner', 'Agencies', '/tags/Agencies/agency-owner.svg', true, 'official', 0, 'Official Badge · Granted by Admin', 30),
  ('agencies__agency-partner', 'agency-partner', 'Agency Partner', 'Agencies', '/tags/Agencies/agency-partner.svg', true, 'official', 0, 'Official Badge · Granted by Admin', 40),
  ('agencies__diamond-agency', 'diamond-agency', 'Diamond Agency', 'Agencies', '/tags/Agencies/diamond-agency.svg', true, 'official', 0, 'Official Badge · Granted by Admin', 50),
  ('agencies__elite-agency', 'elite-agency', 'Elite Agency', 'Agencies', '/tags/Agencies/elite-agency.svg', true, 'official', 0, 'Official Badge · Granted by Admin', 60),
  ('agencies__official-diamond-agency', 'official-diamond-agency', 'Official Diamond Agency', 'Agencies', '/tags/Agencies/official-diamond-agency.svg', true, 'official', 0, 'Official Badge · Granted by Admin', 70),
  ('agencies__platinum-agency', 'platinum-agency', 'Platinum Agency', 'Agencies', '/tags/Agencies/platinum-agency.svg', true, 'official', 0, 'Official Badge · Granted by Admin', 80),
  ('agencies__star-recruiter', 'star-recruiter', 'Star Recruiter', 'Agencies', '/tags/Agencies/star-recruiter.svg', true, 'official', 0, 'Official Badge · Granted by Admin', 90),
  ('agencies__talent-manager', 'talent-manager', 'Talent Manager', 'Agencies', '/tags/Agencies/talent-manager.svg', true, 'official', 0, 'Official Badge · Granted by Admin', 100),
  ('arts__animator', 'animator', 'Animator', 'Arts', '/tags/Arts/animator.svg', false, 'content_count', 1, 'Share 1 Posts/Overs to retain', 110),
  ('arts__art-director', 'art-director', 'Art Director', 'Arts', '/tags/Arts/art-director.svg', false, 'content_count', 2, 'Share 2 Posts/Overs to retain', 120),
  ('arts__craft-master', 'craft-master', 'Craft Master', 'Arts', '/tags/Arts/craft-master.svg', false, 'content_count', 4, 'Share 4 Posts/Overs to retain', 130),
  ('arts__creative-genius', 'creative-genius', 'Creative Genius', 'Arts', '/tags/Arts/creative-genius.svg', false, 'content_count', 6, 'Share 6 Posts/Overs to retain', 140),
  ('arts__designer', 'designer', 'Designer', 'Arts', '/tags/Arts/designer.svg', false, 'content_count', 10, 'Share 10 Posts/Overs to retain', 150),
  ('arts__digital-artist', 'digital-artist', 'Digital Artist', 'Arts', '/tags/Arts/digital-artist.svg', false, 'content_count', 15, 'Share 15 Posts/Overs to retain', 160),
  ('arts__fashion-icon', 'fashion-icon', 'Fashion Icon', 'Arts', '/tags/Arts/fashion-icon.svg', false, 'content_count', 22, 'Share 22 Posts/Overs to retain', 170),
  ('arts__illustrator', 'illustrator', 'Illustrator', 'Arts', '/tags/Arts/illustrator.svg', false, 'content_count', 30, 'Share 30 Posts/Overs to retain', 180),
  ('arts__painter', 'painter', 'Painter', 'Arts', '/tags/Arts/painter.svg', false, 'content_count', 45, 'Share 45 Posts/Overs to retain', 190),
  ('arts__photographer', 'photographer', 'Photographer', 'Arts', '/tags/Arts/photographer.svg', false, 'content_count', 60, 'Share 60 Posts/Overs to retain', 200),
  ('community__ambassador', 'ambassador', 'Ambassador', 'Community', '/tags/Community/ambassador.svg', true, 'official', 0, 'Official Badge · Granted by Admin', 210),
  ('community__club-leader', 'club-leader', 'Club Leader', 'Community', '/tags/Community/club-leader.svg', false, 'followers', 25, 'Reach 25 followers', 220),
  ('community__community-hero', 'community-hero', 'Community Hero', 'Community', '/tags/Community/community-hero.svg', false, 'followers', 100, 'Reach 100 followers', 230),
  ('community__event-organizer', 'event-organizer', 'Event Organizer', 'Community', '/tags/Community/event-organizer.svg', false, 'followers', 50, 'Reach 50 followers', 240),
  ('community__mentor', 'mentor', 'Mentor', 'Community', '/tags/Community/mentor.svg', false, 'followers', 10, 'Reach 10 followers', 250),
  ('community__room-captain', 'room-captain', 'Room Captain', 'Community', '/tags/Community/room-captain.svg', false, 'rooms_hosted', 3, 'Host 3 live rooms', 260),
  ('community__room-owner', 'room-owner', 'Room Owner', 'Community', '/tags/Community/room-owner.svg', false, 'rooms_hosted', 1, 'Host 1 live room', 270),
  ('community__team-leader', 'team-leader', 'Team Leader', 'Community', '/tags/Community/team-leader.svg', false, 'followers', 5, 'Reach 5 followers', 280),
  ('community__volunteer-captain', 'volunteer-captain', 'Volunteer Captain', 'Community', '/tags/Community/volunteer-captain.svg', true, 'official', 0, 'Official Badge · Granted by Admin', 290),
  ('community__welcome-crew', 'welcome-crew', 'Welcome Crew', 'Community', '/tags/Community/welcome-crew.svg', true, 'official', 0, 'Official Badge · Granted by Admin', 300),
  ('creators__content-creator', 'content-creator', 'Content Creator', 'Creators', '/tags/Creators/content-creator.svg', false, 'content_count', 1, 'Publish 1 Post or Over', 310),
  ('creators__creative-lead', 'creative-lead', 'Creative Lead', 'Creators', '/tags/Creators/creative-lead.svg', false, 'content_count', 12, 'Publish 12 Posts & Overs', 320),
  ('creators__film-director', 'film-director', 'Film Director', 'Creators', '/tags/Creators/film-director.svg', false, 'content_count', 25, 'Publish 25 Posts & Overs', 330),
  ('creators__reel-star', 'reel-star', 'Reel Star', 'Creators', '/tags/Creators/reel-star.svg', false, 'content_count', 5, 'Publish 5 Posts & Overs', 340),
  ('creators__storyteller', 'storyteller', 'Storyteller', 'Creators', '/tags/Creators/storyteller.svg', false, 'content_count', 2, 'Publish 2 Posts & Overs', 350),
  ('creators__top-creator', 'top-creator', 'Top Creator', 'Creators', '/tags/Creators/top-creator.svg', false, 'content_count', 40, 'Publish 40 Posts & Overs', 360),
  ('creators__trendsetter', 'trendsetter', 'Trendsetter', 'Creators', '/tags/Creators/trendsetter.svg', false, 'content_count', 18, 'Publish 18 Posts & Overs', 370),
  ('creators__video-artist', 'video-artist', 'Video Artist', 'Creators', '/tags/Creators/video-artist.svg', false, 'content_count', 8, 'Publish 8 Posts & Overs', 380),
  ('creators__viral-sensation', 'viral-sensation', 'Viral Sensation', 'Creators', '/tags/Creators/viral-sensation.svg', false, 'content_count', 60, 'Publish 60 Posts & Overs', 390),
  ('creators__vlogger', 'vlogger', 'Vlogger', 'Creators', '/tags/Creators/vlogger.svg', false, 'content_count', 3, 'Publish 3 Posts & Overs', 400),
  ('events__anniversary-star', 'anniversary-star', 'Anniversary Star', 'Events', '/tags/Events/anniversary-star.svg', false, 'rooms_hosted', 1, 'Host 1 rooms to retain', 410),
  ('events__birthday-star', 'birthday-star', 'Birthday Star', 'Events', '/tags/Events/birthday-star.svg', false, 'rooms_hosted', 2, 'Host 2 rooms to retain', 420),
  ('events__contest-winner', 'contest-winner', 'Contest Winner', 'Events', '/tags/Events/contest-winner.svg', false, 'rooms_hosted', 4, 'Host 4 rooms to retain', 430),
  ('events__event-champion', 'event-champion', 'Event Champion', 'Events', '/tags/Events/event-champion.svg', false, 'rooms_hosted', 6, 'Host 6 rooms to retain', 440),
  ('events__festival-host', 'festival-host', 'Festival Host', 'Events', '/tags/Events/festival-host.svg', false, 'rooms_hosted', 10, 'Host 10 rooms to retain', 450),
  ('events__gala-guest', 'gala-guest', 'Gala Guest', 'Events', '/tags/Events/gala-guest.svg', false, 'rooms_hosted', 15, 'Host 15 rooms to retain', 460),
  ('events__grand-finalist', 'grand-finalist', 'Grand Finalist', 'Events', '/tags/Events/grand-finalist.svg', false, 'rooms_hosted', 20, 'Host 20 rooms to retain', 470),
  ('events__lucky-draw-star', 'lucky-draw-star', 'Lucky Draw Star', 'Events', '/tags/Events/lucky-draw-star.svg', false, 'rooms_hosted', 30, 'Host 30 rooms to retain', 480),
  ('events__party-starter', 'party-starter', 'Party Starter', 'Events', '/tags/Events/party-starter.svg', false, 'rooms_hosted', 45, 'Host 45 rooms to retain', 490),
  ('events__spotlight-guest', 'spotlight-guest', 'Spotlight Guest', 'Events', '/tags/Events/spotlight-guest.svg', false, 'rooms_hosted', 65, 'Host 65 rooms to retain', 500),
  ('gaming__arena-queen', 'arena-queen', 'Arena Queen', 'Gaming', '/tags/Gaming/arena-queen.svg', false, 'followers', 2, 'Maintain 2 followers', 510),
  ('gaming__battle-master', 'battle-master', 'Battle Master', 'Gaming', '/tags/Gaming/battle-master.svg', false, 'followers', 5, 'Maintain 5 followers', 520),
  ('gaming__clutch-king', 'clutch-king', 'Clutch King', 'Gaming', '/tags/Gaming/clutch-king.svg', false, 'followers', 10, 'Maintain 10 followers', 530),
  ('gaming__esports-captain', 'esports-captain', 'Esports Captain', 'Gaming', '/tags/Gaming/esports-captain.svg', false, 'followers', 18, 'Maintain 18 followers', 540),
  ('gaming__final-boss', 'final-boss', 'Final Boss', 'Gaming', '/tags/Gaming/final-boss.svg', false, 'followers', 30, 'Maintain 30 followers', 550),
  ('gaming__game-streamer', 'game-streamer', 'Game Streamer', 'Gaming', '/tags/Gaming/game-streamer.svg', false, 'followers', 45, 'Maintain 45 followers', 560),
  ('gaming__mvp', 'mvp', 'Mvp', 'Gaming', '/tags/Gaming/mvp.svg', false, 'followers', 65, 'Maintain 65 followers', 570),
  ('gaming__pro-gamer', 'pro-gamer', 'Pro Gamer', 'Gaming', '/tags/Gaming/pro-gamer.svg', false, 'followers', 90, 'Maintain 90 followers', 580),
  ('gaming__speedrunner', 'speedrunner', 'Speedrunner', 'Gaming', '/tags/Gaming/speedrunner.svg', false, 'followers', 130, 'Maintain 130 followers', 590),
  ('gaming__squad-leader', 'squad-leader', 'Squad Leader', 'Gaming', '/tags/Gaming/squad-leader.svg', false, 'followers', 200, 'Maintain 200 followers', 600),
  ('gifting__big-heart', 'big-heart', 'Big Heart', 'Gifting', '/tags/Gifting/big-heart.svg', false, 'gift_sent', 1000, 'Send 1K 💎 in room gifts', 610),
  ('gifting__generous-soul', 'generous-soul', 'Generous Soul', 'Gifting', '/tags/Gifting/generous-soul.svg', false, 'gift_sent', 5000, 'Send 5K 💎 in room gifts', 620),
  ('gifting__gift-king', 'gift-king', 'Gift King', 'Gifting', '/tags/Gifting/gift-king.svg', false, 'gift_sent', 250000, 'Send 250K 💎 in room gifts', 630),
  ('gifting__gift-legend', 'gift-legend', 'Gift Legend', 'Gifting', '/tags/Gifting/gift-legend.svg', false, 'gift_sent', 1000000, 'Send 1M 💎 in room gifts', 640),
  ('gifting__gift-master', 'gift-master', 'Gift Master', 'Gifting', '/tags/Gifting/gift-master.svg', false, 'gift_sent', 100000, 'Send 100K 💎 in room gifts', 650),
  ('gifting__gift-queen', 'gift-queen', 'Gift Queen', 'Gifting', '/tags/Gifting/gift-queen.svg', false, 'gift_sent', 250000, 'Send 250K 💎 in room gifts', 660),
  ('gifting__lucky-gifter', 'lucky-gifter', 'Lucky Gifter', 'Gifting', '/tags/Gifting/lucky-gifter.svg', false, 'gift_sent', 15000, 'Send 15K 💎 in room gifts', 670),
  ('gifting__rose-giver', 'rose-giver', 'Rose Giver', 'Gifting', '/tags/Gifting/rose-giver.svg', false, 'gift_sent', 100, 'Send 100 💎 in room gifts', 680),
  ('gifting__top-gifter', 'top-gifter', 'Top Gifter', 'Gifting', '/tags/Gifting/top-gifter.svg', false, 'gift_sent', 50000, 'Send 50K 💎 in room gifts', 690),
  ('gifting__treasure-keeper', 'treasure-keeper', 'Treasure Keeper', 'Gifting', '/tags/Gifting/treasure-keeper.svg', false, 'gift_sent', 500000, 'Send 500K 💎 in room gifts', 700),
  ('hosting__elite-host', 'elite-host', 'Elite Host', 'Hosting', '/tags/Hosting/elite-host.svg', false, 'rooms_hosted', 12, 'Host 12 live audio rooms', 710),
  ('hosting__golden-voice', 'golden-voice', 'Golden Voice', 'Hosting', '/tags/Hosting/golden-voice.svg', false, 'rooms_hosted', 8, 'Host 8 live audio rooms', 720),
  ('hosting__host-of-the-week', 'host-of-the-week', 'Host Of The Week', 'Hosting', '/tags/Hosting/host-of-the-week.svg', false, 'rooms_hosted', 25, 'Host 25 live audio rooms', 730),
  ('hosting__live-legend', 'live-legend', 'Live Legend', 'Hosting', '/tags/Hosting/live-legend.svg', false, 'rooms_hosted', 60, 'Host 60 live audio rooms', 740),
  ('hosting__master-host', 'master-host', 'Master Host', 'Hosting', '/tags/Hosting/master-host.svg', false, 'rooms_hosted', 18, 'Host 18 live audio rooms', 750),
  ('hosting__prime-host', 'prime-host', 'Prime Host', 'Hosting', '/tags/Hosting/prime-host.svg', false, 'rooms_hosted', 3, 'Host 3 live audio rooms', 760),
  ('hosting__rising-host', 'rising-host', 'Rising Host', 'Hosting', '/tags/Hosting/rising-host.svg', false, 'rooms_hosted', 2, 'Host 2 live audio rooms', 770),
  ('hosting__star-anchor', 'star-anchor', 'Star Anchor', 'Hosting', '/tags/Hosting/star-anchor.svg', false, 'rooms_hosted', 5, 'Host 5 live audio rooms', 780),
  ('hosting__superstar-host', 'superstar-host', 'Superstar Host', 'Hosting', '/tags/Hosting/superstar-host.svg', false, 'rooms_hosted', 40, 'Host 40 live audio rooms', 790),
  ('hosting__trainee-host', 'trainee-host', 'Trainee Host', 'Hosting', '/tags/Hosting/trainee-host.svg', false, 'rooms_hosted', 1, 'Host 1 live audio room', 800),
  ('learning__book-lover', 'book-lover', 'Book Lover', 'Learning', '/tags/Learning/book-lover.svg', false, 'content_count', 1, 'Share 1 Posts/Overs to retain', 810),
  ('learning__debate-champion', 'debate-champion', 'Debate Champion', 'Learning', '/tags/Learning/debate-champion.svg', false, 'content_count', 2, 'Share 2 Posts/Overs to retain', 820),
  ('learning__knowledge-guru', 'knowledge-guru', 'Knowledge Guru', 'Learning', '/tags/Learning/knowledge-guru.svg', false, 'content_count', 4, 'Share 4 Posts/Overs to retain', 830),
  ('learning__language-buddy', 'language-buddy', 'Language Buddy', 'Learning', '/tags/Learning/language-buddy.svg', false, 'content_count', 6, 'Share 6 Posts/Overs to retain', 840),
  ('learning__quiz-master', 'quiz-master', 'Quiz Master', 'Learning', '/tags/Learning/quiz-master.svg', false, 'content_count', 10, 'Share 10 Posts/Overs to retain', 850),
  ('learning__researcher', 'researcher', 'Researcher', 'Learning', '/tags/Learning/researcher.svg', false, 'content_count', 15, 'Share 15 Posts/Overs to retain', 860),
  ('learning__scholar', 'scholar', 'Scholar', 'Learning', '/tags/Learning/scholar.svg', false, 'content_count', 22, 'Share 22 Posts/Overs to retain', 870),
  ('learning__study-captain', 'study-captain', 'Study Captain', 'Learning', '/tags/Learning/study-captain.svg', false, 'content_count', 30, 'Share 30 Posts/Overs to retain', 880),
  ('learning__teacher', 'teacher', 'Teacher', 'Learning', '/tags/Learning/teacher.svg', false, 'content_count', 45, 'Share 45 Posts/Overs to retain', 890),
  ('learning__tutor', 'tutor', 'Tutor', 'Learning', '/tags/Learning/tutor.svg', false, 'content_count', 60, 'Share 60 Posts/Overs to retain', 900),
  ('milestones__day-one', 'day-one', 'Day One', 'Milestones', '/tags/Milestones/day-one.svg', false, 'daily_claims', 1, 'Claim 1 daily diamond reward', 910),
  ('milestones__early-adopter', 'early-adopter', 'Early Adopter', 'Milestones', '/tags/Milestones/early-adopter.svg', false, 'daily_claims', 7, '7-day daily reward streak', 920),
  ('milestones__first-wave', 'first-wave', 'First Wave', 'Milestones', '/tags/Milestones/first-wave.svg', false, 'daily_claims', 3, 'Claim 3 daily rewards', 930),
  ('milestones__founding-member', 'founding-member', 'Founding Member', 'Milestones', '/tags/Milestones/founding-member.svg', true, 'official', 0, 'Official Badge · Granted by Admin', 940),
  ('milestones__handover-og', 'handover-og', 'Handover Og', 'Milestones', '/tags/Milestones/handover-og.svg', true, 'official', 0, 'Official Badge · Granted by Admin', 950),
  ('milestones__level-100', 'level-100', 'Level 100', 'Milestones', '/tags/Milestones/level-100.svg', false, 'gifting_xp', 15000000, 'Reach VIP 10 (15M XP)', 960),
  ('milestones__one-year-club', 'one-year-club', 'One Year Club', 'Milestones', '/tags/Milestones/one-year-club.svg', false, 'daily_claims', 30, 'Complete 30-day daily reward cycle', 970),
  ('milestones__streak-master', 'streak-master', 'Streak Master', 'Milestones', '/tags/Milestones/streak-master.svg', false, 'daily_claims', 14, '14-day daily reward streak', 980),
  ('milestones__three-year-club', 'three-year-club', 'Three Year Club', 'Milestones', '/tags/Milestones/three-year-club.svg', false, 'followers', 300, 'Reach 300 followers', 990),
  ('milestones__two-year-club', 'two-year-club', 'Two Year Club', 'Milestones', '/tags/Milestones/two-year-club.svg', false, 'followers', 150, 'Reach 150 followers', 1000),
  ('music__karaoke-king', 'karaoke-king', 'Karaoke King', 'Music', '/tags/Music/karaoke-king.svg', false, 'rooms_hosted', 1, 'Host 1 rooms to retain', 1010),
  ('music__karaoke-queen', 'karaoke-queen', 'Karaoke Queen', 'Music', '/tags/Music/karaoke-queen.svg', false, 'rooms_hosted', 2, 'Host 2 rooms to retain', 1020),
  ('music__live-dj', 'live-dj', 'Live Dj', 'Music', '/tags/Music/live-dj.svg', false, 'rooms_hosted', 4, 'Host 4 rooms to retain', 1030),
  ('music__melody-maker', 'melody-maker', 'Melody Maker', 'Music', '/tags/Music/melody-maker.svg', false, 'rooms_hosted', 6, 'Host 6 rooms to retain', 1040),
  ('music__music-maestro', 'music-maestro', 'Music Maestro', 'Music', '/tags/Music/music-maestro.svg', false, 'rooms_hosted', 10, 'Host 10 rooms to retain', 1050),
  ('music__music-producer', 'music-producer', 'Music Producer', 'Music', '/tags/Music/music-producer.svg', false, 'rooms_hosted', 15, 'Host 15 rooms to retain', 1060),
  ('music__rap-artist', 'rap-artist', 'Rap Artist', 'Music', '/tags/Music/rap-artist.svg', false, 'rooms_hosted', 20, 'Host 20 rooms to retain', 1070),
  ('music__songwriter', 'songwriter', 'Songwriter', 'Music', '/tags/Music/songwriter.svg', false, 'rooms_hosted', 30, 'Host 30 rooms to retain', 1080),
  ('music__star-singer', 'star-singer', 'Star Singer', 'Music', '/tags/Music/star-singer.svg', false, 'rooms_hosted', 45, 'Host 45 rooms to retain', 1090),
  ('music__vocal-star', 'vocal-star', 'Vocal Star', 'Music', '/tags/Music/vocal-star.svg', false, 'rooms_hosted', 65, 'Host 65 rooms to retain', 1100),
  ('rankings__bronze-star', 'bronze-star', 'Bronze Star', 'Rankings', '/tags/Rankings/bronze-star.svg', false, 'gift_recv', 1000, 'Receive 1K 💎 in room gifts', 1110),
  ('rankings__diamond-star', 'diamond-star', 'Diamond Star', 'Rankings', '/tags/Rankings/diamond-star.svg', false, 'gift_recv', 350000, 'Receive 350K 💎 in room gifts', 1120),
  ('rankings__gold-star', 'gold-star', 'Gold Star', 'Rankings', '/tags/Rankings/gold-star.svg', false, 'gift_recv', 50000, 'Receive 50K 💎 in room gifts', 1130),
  ('rankings__grandmaster', 'grandmaster', 'Grandmaster', 'Rankings', '/tags/Rankings/grandmaster.svg', false, 'gift_recv', 1500000, 'Receive 1.5M 💎 in room gifts', 1140),
  ('rankings__master', 'master', 'Master', 'Rankings', '/tags/Rankings/master.svg', false, 'gift_recv', 750000, 'Receive 750K 💎 in room gifts', 1150),
  ('rankings__no-1-worldwide', 'no-1-worldwide', 'No 1 Worldwide', 'Rankings', '/tags/Rankings/no-1-worldwide.svg', false, 'gift_recv', 5000000, 'Receive 5M 💎 in room gifts', 1160),
  ('rankings__platinum-star', 'platinum-star', 'Platinum Star', 'Rankings', '/tags/Rankings/platinum-star.svg', false, 'gift_recv', 150000, 'Receive 150K 💎 in room gifts', 1170),
  ('rankings__rookie', 'rookie', 'Rookie', 'Rankings', '/tags/Rankings/rookie.svg', false, 'gift_recv', 100, 'Receive 100 💎 in room gifts', 1180),
  ('rankings__silver-star', 'silver-star', 'Silver Star', 'Rankings', '/tags/Rankings/silver-star.svg', false, 'gift_recv', 10000, 'Receive 10K 💎 in room gifts', 1190),
  ('rankings__world-champion', 'world-champion', 'World Champion', 'Rankings', '/tags/Rankings/world-champion.svg', false, 'gift_recv', 3000000, 'Receive 3M 💎 in room gifts', 1200),
  ('romance__cupid', 'cupid', 'Cupid', 'Romance', '/tags/Romance/cupid.svg', false, 'gift_sent', 200, 'Gift 200 💎 to retain', 1210),
  ('romance__forever-yours', 'forever-yours', 'Forever Yours', 'Romance', '/tags/Romance/forever-yours.svg', false, 'gift_sent', 1000, 'Gift 1K 💎 to retain', 1220),
  ('romance__heart-of-gold', 'heart-of-gold', 'Heart Of Gold', 'Romance', '/tags/Romance/heart-of-gold.svg', false, 'gift_sent', 3000, 'Gift 3K 💎 to retain', 1230),
  ('romance__heart-stealer', 'heart-stealer', 'Heart Stealer', 'Romance', '/tags/Romance/heart-stealer.svg', false, 'gift_sent', 8000, 'Gift 8K 💎 to retain', 1240),
  ('romance__love-angel', 'love-angel', 'Love Angel', 'Romance', '/tags/Romance/love-angel.svg', false, 'gift_sent', 15000, 'Gift 15K 💎 to retain', 1250),
  ('romance__lovebirds', 'lovebirds', 'Lovebirds', 'Romance', '/tags/Romance/lovebirds.svg', false, 'gift_sent', 30000, 'Gift 30K 💎 to retain', 1260),
  ('romance__perfect-match', 'perfect-match', 'Perfect Match', 'Romance', '/tags/Romance/perfect-match.svg', false, 'gift_sent', 60000, 'Gift 60K 💎 to retain', 1270),
  ('romance__secret-admirer', 'secret-admirer', 'Secret Admirer', 'Romance', '/tags/Romance/secret-admirer.svg', false, 'gift_sent', 120000, 'Gift 120K 💎 to retain', 1280),
  ('romance__soulmate', 'soulmate', 'Soulmate', 'Romance', '/tags/Romance/soulmate.svg', false, 'gift_sent', 250000, 'Gift 250K 💎 to retain', 1290),
  ('romance__sweetheart', 'sweetheart', 'Sweetheart', 'Romance', '/tags/Romance/sweetheart.svg', false, 'gift_sent', 500000, 'Gift 500K 💎 to retain', 1300),
  ('sports__all-star', 'all-star', 'All Star', 'Sports', '/tags/Sports/all-star.svg', false, 'followers', 2, 'Maintain 2 followers', 1310),
  ('sports__cricket-champ', 'cricket-champ', 'Cricket Champ', 'Sports', '/tags/Sports/cricket-champ.svg', false, 'followers', 5, 'Maintain 5 followers', 1320),
  ('sports__fitness-coach', 'fitness-coach', 'Fitness Coach', 'Sports', '/tags/Sports/fitness-coach.svg', false, 'followers', 10, 'Maintain 10 followers', 1330),
  ('sports__football-star', 'football-star', 'Football Star', 'Sports', '/tags/Sports/football-star.svg', false, 'followers', 18, 'Maintain 18 followers', 1340),
  ('sports__goal-machine', 'goal-machine', 'Goal Machine', 'Sports', '/tags/Sports/goal-machine.svg', false, 'followers', 30, 'Maintain 30 followers', 1350),
  ('sports__hall-of-fame', 'hall-of-fame', 'Hall Of Fame', 'Sports', '/tags/Sports/hall-of-fame.svg', false, 'followers', 45, 'Maintain 45 followers', 1360),
  ('sports__league-winner', 'league-winner', 'League Winner', 'Sports', '/tags/Sports/league-winner.svg', false, 'followers', 65, 'Maintain 65 followers', 1370),
  ('sports__marathon-pro', 'marathon-pro', 'Marathon Pro', 'Sports', '/tags/Sports/marathon-pro.svg', false, 'followers', 90, 'Maintain 90 followers', 1380),
  ('sports__power-hitter', 'power-hitter', 'Power Hitter', 'Sports', '/tags/Sports/power-hitter.svg', false, 'followers', 130, 'Maintain 130 followers', 1390),
  ('sports__team-captain', 'team-captain', 'Team Captain', 'Sports', '/tags/Sports/team-captain.svg', false, 'followers', 200, 'Maintain 200 followers', 1400),
  ('staff__administrator', 'administrator', 'Administrator', 'Staff', '/tags/Staff/administrator.svg', true, 'official', 0, 'Official Badge · Granted by Admin', 1410),
  ('staff__community-lead', 'community-lead', 'Community Lead', 'Staff', '/tags/Staff/community-lead.svg', true, 'official', 0, 'Official Badge · Granted by Admin', 1420),
  ('staff__help-desk', 'help-desk', 'Help Desk', 'Staff', '/tags/Staff/help-desk.svg', true, 'official', 0, 'Official Badge · Granted by Admin', 1430),
  ('staff__moderator', 'moderator', 'Moderator', 'Staff', '/tags/Staff/moderator.svg', true, 'official', 0, 'Official Badge · Granted by Admin', 1440),
  ('staff__official-staff', 'official-staff', 'Official Staff', 'Staff', '/tags/Staff/official-staff.svg', true, 'official', 0, 'Official Badge · Granted by Admin', 1450),
  ('staff__operations-lead', 'operations-lead', 'Operations Lead', 'Staff', '/tags/Staff/operations-lead.svg', true, 'official', 0, 'Official Badge · Granted by Admin', 1460),
  ('staff__room-admin', 'room-admin', 'Room Admin', 'Staff', '/tags/Staff/room-admin.svg', true, 'official', 0, 'Official Badge · Granted by Admin', 1470),
  ('staff__safety-lead', 'safety-lead', 'Safety Lead', 'Staff', '/tags/Staff/safety-lead.svg', true, 'official', 0, 'Official Badge · Granted by Admin', 1480),
  ('staff__senior-moderator', 'senior-moderator', 'Senior Moderator', 'Staff', '/tags/Staff/senior-moderator.svg', true, 'official', 0, 'Official Badge · Granted by Admin', 1490),
  ('staff__support-team', 'support-team', 'Support Team', 'Staff', '/tags/Staff/support-team.svg', true, 'official', 0, 'Official Badge · Granted by Admin', 1500),
  ('technology__ai-builder', 'ai-builder', 'Ai Builder', 'Technology', '/tags/Technology/ai-builder.svg', false, 'content_count', 1, 'Share 1 Posts/Overs to retain', 1510),
  ('technology__app-creator', 'app-creator', 'App Creator', 'Technology', '/tags/Technology/app-creator.svg', false, 'content_count', 2, 'Share 2 Posts/Overs to retain', 1520),
  ('technology__cloud-engineer', 'cloud-engineer', 'Cloud Engineer', 'Technology', '/tags/Technology/cloud-engineer.svg', false, 'content_count', 4, 'Share 4 Posts/Overs to retain', 1530),
  ('technology__code-wizard', 'code-wizard', 'Code Wizard', 'Technology', '/tags/Technology/code-wizard.svg', false, 'content_count', 6, 'Share 6 Posts/Overs to retain', 1540),
  ('technology__data-scientist', 'data-scientist', 'Data Scientist', 'Technology', '/tags/Technology/data-scientist.svg', false, 'content_count', 10, 'Share 10 Posts/Overs to retain', 1550),
  ('technology__developer', 'developer', 'Developer', 'Technology', '/tags/Technology/developer.svg', false, 'content_count', 15, 'Share 15 Posts/Overs to retain', 1560),
  ('technology__open-source-hero', 'open-source-hero', 'Open Source Hero', 'Technology', '/tags/Technology/open-source-hero.svg', false, 'content_count', 22, 'Share 22 Posts/Overs to retain', 1570),
  ('technology__product-lead', 'product-lead', 'Product Lead', 'Technology', '/tags/Technology/product-lead.svg', false, 'content_count', 30, 'Share 30 Posts/Overs to retain', 1580),
  ('technology__tech-founder', 'tech-founder', 'Tech Founder', 'Technology', '/tags/Technology/tech-founder.svg', true, 'official', 0, 'Official Badge · Granted by Admin', 1590),
  ('technology__tech-mentor', 'tech-mentor', 'Tech Mentor', 'Technology', '/tags/Technology/tech-mentor.svg', false, 'content_count', 60, 'Share 60 Posts/Overs to retain', 1600),
  ('travel__adventure-king', 'adventure-king', 'Adventure King', 'Travel', '/tags/Travel/adventure-king.svg', false, 'content_count', 1, 'Share 1 Posts/Overs to retain', 1610),
  ('travel__beach-lover', 'beach-lover', 'Beach Lover', 'Travel', '/tags/Travel/beach-lover.svg', false, 'content_count', 2, 'Share 2 Posts/Overs to retain', 1620),
  ('travel__city-insider', 'city-insider', 'City Insider', 'Travel', '/tags/Travel/city-insider.svg', false, 'content_count', 4, 'Share 4 Posts/Overs to retain', 1630),
  ('travel__explorer', 'explorer', 'Explorer', 'Travel', '/tags/Travel/explorer.svg', false, 'content_count', 6, 'Share 6 Posts/Overs to retain', 1640),
  ('travel__globetrotter', 'globetrotter', 'Globetrotter', 'Travel', '/tags/Travel/globetrotter.svg', false, 'content_count', 10, 'Share 10 Posts/Overs to retain', 1650),
  ('travel__mountain-soul', 'mountain-soul', 'Mountain Soul', 'Travel', '/tags/Travel/mountain-soul.svg', false, 'content_count', 15, 'Share 15 Posts/Overs to retain', 1660),
  ('travel__road-tripper', 'road-tripper', 'Road Tripper', 'Travel', '/tags/Travel/road-tripper.svg', false, 'content_count', 22, 'Share 22 Posts/Overs to retain', 1670),
  ('travel__trailblazer', 'trailblazer', 'Trailblazer', 'Travel', '/tags/Travel/trailblazer.svg', false, 'content_count', 30, 'Share 30 Posts/Overs to retain', 1680),
  ('travel__travel-guide', 'travel-guide', 'Travel Guide', 'Travel', '/tags/Travel/travel-guide.svg', false, 'content_count', 45, 'Share 45 Posts/Overs to retain', 1690),
  ('travel__world-traveler', 'world-traveler', 'World Traveler', 'Travel', '/tags/Travel/world-traveler.svg', false, 'content_count', 60, 'Share 60 Posts/Overs to retain', 1700),
  ('vip__diamond-vip', 'diamond-vip', 'Diamond Vip', 'VIP', '/tags/VIP/diamond-vip.svg', false, 'gifting_xp', 2000000, 'Reach 2M Gifting XP', 1710),
  ('vip__elite-vip', 'elite-vip', 'Elite Vip', 'VIP', '/tags/VIP/elite-vip.svg', false, 'gifting_xp', 5000000, 'Reach 5M Gifting XP', 1720),
  ('vip__eternal-vip', 'eternal-vip', 'Eternal Vip', 'VIP', '/tags/VIP/eternal-vip.svg', false, 'gifting_xp', 15000000, 'Reach 15M Gifting XP', 1730),
  ('vip__gold-vip', 'gold-vip', 'Gold Vip', 'VIP', '/tags/VIP/gold-vip.svg', false, 'gifting_xp', 500000, 'Reach 500K Gifting XP', 1740),
  ('vip__imperial-vip', 'imperial-vip', 'Imperial Vip', 'VIP', '/tags/VIP/imperial-vip.svg', false, 'gifting_xp', 7500000, 'Reach 7.5M Gifting XP', 1750),
  ('vip__legendary-vip', 'legendary-vip', 'Legendary Vip', 'VIP', '/tags/VIP/legendary-vip.svg', false, 'gifting_xp', 10000000, 'Reach 10M Gifting XP', 1760),
  ('vip__platinum-vip', 'platinum-vip', 'Platinum Vip', 'VIP', '/tags/VIP/platinum-vip.svg', false, 'gifting_xp', 1000000, 'Reach 1M Gifting XP', 1770),
  ('vip__royal-vip', 'royal-vip', 'Royal Vip', 'VIP', '/tags/VIP/royal-vip.svg', false, 'gifting_xp', 3500000, 'Reach 3.5M Gifting XP', 1780),
  ('vip__silver-vip', 'silver-vip', 'Silver Vip', 'VIP', '/tags/VIP/silver-vip.svg', false, 'gifting_xp', 250000, 'Reach 250K Gifting XP', 1790),
  ('vip__vip-member', 'vip-member', 'Vip Member', 'VIP', '/tags/VIP/vip-member.svg', false, 'gifting_xp', 1, 'Reach 1 Gifting XP', 1800)
on conflict (id) do update set
  slug = excluded.slug,
  name = excluded.name,
  category = excluded.category,
  svg_url = excluded.svg_url,
  is_official_only = excluded.is_official_only,
  req_type = excluded.req_type,
  req_threshold = excluded.req_threshold,
  req_label = excluded.req_label,
  sort_order = excluded.sort_order;

create or replace function public.sync_and_get_user_tags(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_prof public.profiles%rowtype;
  v_followers bigint := 0;
  v_rooms_hosted bigint := 0;
  v_content_count bigint := 0;
  v_daily_claims bigint := 0;
  v_result jsonb := '[]'::jsonb;
begin
  if p_user_id is null then
    return '[]'::jsonb;
  end if;

  select * into v_prof from public.profiles where id = p_user_id;
  if not found then
    return '[]'::jsonb;
  end if;

  -- Remove expired tags automatically
  delete from public.user_tags
  where user_id = p_user_id
    and expires_at is not null
    and expires_at <= now();

  select count(*)::bigint into v_followers
  from public.follows
  where following_id = p_user_id;

  select count(*)::bigint into v_rooms_hosted
  from public.audio_rooms
  where host_id = p_user_id;

  select (
    (select count(*) from public.posts where author_id = p_user_id and coalesce(is_deleted, false) = false) +
    (select count(*) from public.overs where author_id = p_user_id)
  )::bigint into v_content_count;

  select count(*)::bigint into v_daily_claims
  from public.daily_diamond_claims
  where profile_id = p_user_id;

  -- Rolling 7-day grant/renewal for every non-official tag whose minimum requirement is currently met
  insert into public.user_tags (
    user_id, tag_id, is_official_grant, granted_by, last_qualified_at, expires_at
  )
  select
    p_user_id,
    tc.id,
    false,
    'protocol',
    now(),
    now() + interval '7 days'
  from public.tag_catalog tc
  where tc.is_official_only = false
    and (
      (tc.req_type = 'gifting_xp' and coalesce(v_prof.gifting_xp, 0) >= tc.req_threshold)
      or (tc.req_type = 'gift_sent' and coalesce(v_prof.gift_diamonds_sent, 0) >= tc.req_threshold)
      or (tc.req_type = 'gift_recv' and coalesce(v_prof.gift_diamonds_received, 0) >= tc.req_threshold)
      or (tc.req_type = 'followers' and v_followers >= tc.req_threshold)
      or (tc.req_type = 'rooms_hosted' and v_rooms_hosted >= tc.req_threshold)
      or (tc.req_type = 'content_count' and v_content_count >= tc.req_threshold)
      or (tc.req_type = 'daily_claims' and v_daily_claims >= tc.req_threshold)
    )
  on conflict (user_id, tag_id) do update
  set
    last_qualified_at = now(),
    expires_at = case
      when public.user_tags.is_official_grant and public.user_tags.expires_at is null then null
      else now() + interval '7 days'
    end;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', tc.id,
        'slug', tc.slug,
        'name', tc.name,
        'category', tc.category,
        'svg_url', tc.svg_url,
        'is_official_only', tc.is_official_only,
        'is_official_grant', ut.is_official_grant,
        'req_label', tc.req_label,
        'last_qualified_at', ut.last_qualified_at,
        'expires_at', ut.expires_at
      )
      order by ut.is_official_grant desc, tc.sort_order asc
    ),
    '[]'::jsonb
  )
  into v_result
  from public.user_tags ut
  join public.tag_catalog tc on tc.id = ut.tag_id
  where ut.user_id = p_user_id
    and (ut.expires_at is null or ut.expires_at > now());

  return v_result;
end;
$$;

grant execute on function public.sync_and_get_user_tags(uuid) to anon, authenticated;

create or replace function public.admin_grant_user_tag(
  p_target_user_id uuid,
  p_tag_id text,
  p_days integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_expires timestamptz := null;
begin
  if p_target_user_id is null or nullif(trim(coalesce(p_tag_id, '')), '') is null then
    raise exception 'INVALID_ARGS';
  end if;

  if p_days is not null and p_days > 0 then
    v_expires := now() + make_interval(days => p_days);
  end if;

  insert into public.user_tags (
    user_id, tag_id, is_official_grant, granted_by, last_qualified_at, expires_at
  )
  values (
    p_target_user_id, trim(p_tag_id), true, 'rajpanel', now(), v_expires
  )
  on conflict (user_id, tag_id) do update
  set
    is_official_grant = true,
    granted_by = 'rajpanel',
    last_qualified_at = now(),
    expires_at = v_expires;

  return public.sync_and_get_user_tags(p_target_user_id);
end;
$$;

create or replace function public.admin_revoke_user_tag(
  p_target_user_id uuid,
  p_tag_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  delete from public.user_tags
  where user_id = p_target_user_id and tag_id = trim(p_tag_id);
  return public.sync_and_get_user_tags(p_target_user_id);
end;
$$;
