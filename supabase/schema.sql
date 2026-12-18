create table if not exists public.treks (
  id integer primary key, slug text unique not null, name text not null, state text not null,
  altitude_ft integer, difficulty text, season text, days integer, nights integer, route text,
  price_inr integer, active integer not null default 1
);
create table if not exists public.users (
  id bigint generated always as identity primary key, name text not null, phone text unique not null,
  email text not null default '', pass_salt text not null, pass_hash text not null, created_at text not null
);
create table if not exists public.sessions (
  hash text primary key, user_id bigint not null references public.users(id) on delete cascade, expires bigint not null
);
create table if not exists public.inquiries (
  id text primary key, name text not null, phone text not null, email text not null default '',
  trek_id integer not null references public.treks(id), month text not null default 'Not sure yet',
  message text not null default '', status text not null default 'New', admin_note text not null default '',
  created_at text not null, updated_at text not null, user_id bigint references public.users(id) on delete set null,
  start_date text, people integer, travellers text not null default '', emergency_name text not null default '',
  emergency_phone text not null default '', medical text not null default '', terms_at text, terms_version text,
  pay_status text not null default 'Unpaid', pay_method text not null default '', pay_ref text not null default '',
  pay_amount integer, pay_at text
);
create table if not exists public.events (
  id bigint generated always as identity primary key, inquiry_id text not null, actor text not null,
  kind text not null, detail text not null default '', at text not null
);
create table if not exists public.upcoming (
  k integer primary key, title text, tag text, intro text, start_date text, end_date text, reg_date text,
  shown integer not null default 1
);
create index if not exists idx_inq_status on public.inquiries(status);
create index if not exists idx_inq_created on public.inquiries(created_at);
create index if not exists idx_inq_user on public.inquiries(user_id);
create index if not exists idx_events_inq on public.events(inquiry_id);
create index if not exists idx_sessions_user on public.sessions(user_id);
create table if not exists public.reviews (
  id bigint generated always as identity primary key,
  user_id bigint not null,
  name text not null,
  trek text not null,
  rating integer not null check (rating between 1 and 5),
  title text not null default '',
  body text not null,
  status text not null default 'pending',
  reply text not null default '',
  created_at text not null
);
create index if not exists idx_reviews_status on public.reviews(status);
create unique index if not exists uq_reviews_user_trek on public.reviews(user_id, trek);
-- Private tables: only the server (service role key) may read or write. No public policies.
alter table public.treks enable row level security;
alter table public.users enable row level security;
alter table public.sessions enable row level security;
alter table public.inquiries enable row level security;
alter table public.events enable row level security;
alter table public.upcoming enable row level security;
alter table public.reviews enable row level security;
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

-- One-time login / signup / password-reset codes (stored hashed, never in plain text)
create table if not exists public.otps (
  id bigint generated always as identity primary key,
  purpose text not null,
  target text not null,
  code_hash text not null,
  attempts integer not null default 0,
  expires bigint not null,
  created bigint not null
);
create index if not exists idx_otps_target on public.otps(purpose, target);
alter table public.otps enable row level security;
