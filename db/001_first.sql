-- Dialtone's tables. Phone numbers live only in owner_contacts, encrypted.

create table businesses (
  id bigint generated always as identity primary key,
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null,
  trade text not null,
  area text not null,
  services text[] not null default '{}',
  language text not null default 'English',
  call_hours jsonb not null, -- {"days":[1,2,3,4,5],"start":"08:00","end":"17:00"}, Harare time, Monday is 1
  state text not null default 'draft' check (state in ('draft', 'verified', 'listed', 'paused', 'withdrawn', 'test')),
  is_demo boolean not null default false,
  created_at timestamptz not null default now()
);

create table owner_contacts (
  business_id bigint primary key references businesses (id),
  phone_encrypted text not null,
  code_hash text,
  code_expires_at timestamptz,
  code_tries int not null default 0,
  verified_at timestamptz
);

create table consents (
  id bigint generated always as identity primary key,
  business_id bigint not null references businesses (id),
  text_version int not null,
  scope text not null check (scope in ('calls', 'public_example', 'study', 'video', 'other_directories')),
  method text not null,
  given_at timestamptz not null,
  withdrawn_at timestamptz
);

create table tickets (
  id text primary key,
  secret_hash text not null,
  session_hash text not null,
  request_hash text not null unique, -- the one-use token, so the same request can never make two tickets
  business_id bigint not null references businesses (id),
  business_name text not null,
  job jsonb not null,
  state text not null,
  channel text not null check (channel in ('phone', 'simulated')),
  caller_origin text not null,
  asked jsonb not null default '[]',
  decision text check (decision in ('interested', 'declined')),
  decided_at timestamptz,
  created_at timestamptz not null
);
create index tickets_by_session on tickets (session_hash, state);
create index tickets_by_business on tickets (business_id, state);

create table calls (
  ticket_id text not null unique references tickets (id), -- one call for one ticket, ever
  provider_call_id text unique,
  started_at timestamptz not null,
  ended_at timestamptz,
  billed_seconds int,
  outcome text
);
create index calls_by_day on calls (started_at);

create table quotes (
  ticket_id text primary key references tickets (id),
  quote_id text not null unique,
  version int not null,
  amount_minor bigint check (amount_minor > 0),
  currency text check (currency in ('USD', 'ZWG')),
  basis text check (basis in ('whole_job', 'each', 'per_metre', 'per_square_metre')),
  materials text check (materials in ('included', 'extra', 'not_offered')),
  fitting text check (fitting in ('included', 'extra', 'not_offered')),
  transport text check (transport in ('included', 'extra', 'not_offered')),
  tax text check (tax in ('included', 'excluded')),
  conditions text,
  lead_time_days int,
  valid_until timestamptz,
  subtotal_minor bigint,
  total_status text not null,
  evidence jsonb not null default '{}',
  confirmed_at timestamptz,
  replaces text,
  delete_words_after timestamptz not null
);

create table answers (
  ticket_id text not null references tickets (id),
  position int not null,
  turn_id text not null,
  field text,
  value jsonb,
  words text not null,
  result text not null,
  at timestamptz not null,
  delete_after timestamptz not null,
  primary key (ticket_id, position)
);
create index answers_to_delete on answers (delete_after);

create table events (
  id bigint generated always as identity primary key,
  ticket_id text references tickets (id), -- null for "all calls stopped" and "calls allowed"
  type text not null,
  at timestamptz not null
);
-- A provider update that is sent twice is stored once.
create unique index events_once on events (ticket_id, type) where type like 'call_%';
