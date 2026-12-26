-- Cúp, chuỗi ngày học, chứng chỉ (sheet "Báo lỗi web" mục 6).
--
-- Chạy trong: Supabase Dashboard → SQL Editor → New query → Run.
-- An toàn để chạy nhiều lần. Chưa chạy thì web vẫn hoạt động như cũ, chỉ là
-- chưa hiện cúp, chuỗi và chứng chỉ.
--
-- Các bảng này quyết định việc hoàn học phí nên học viên chỉ được ĐỌC phần của
-- mình; mọi thao tác ghi đều do máy chủ thực hiện.

create table if not exists public.lesson_study (
  user_id uuid not null references public.profiles(id) on delete cascade,
  lesson_id uuid not null references public.lessons(id) on delete cascade,
  watched_seconds int not null default 0,
  last_ping_at timestamptz,
  -- Điểm cao nhất từng tab: { "<tabId>": điểm }
  best_scores jsonb not null default '{}'::jsonb,
  -- Điểm trong ngày: { "day": "YYYY-MM-DD", "scores": { "<tabId>": điểm } }
  day_scores jsonb not null default '{}'::jsonb,
  primary key (user_id, lesson_id)
);
create index if not exists lesson_study_user_ping_idx on public.lesson_study (user_id, last_ping_at desc);

-- Một dòng = một cúp đạt được trong một ngày (học lại hôm khác thêm dòng mới).
create table if not exists public.lesson_cups (
  user_id uuid not null references public.profiles(id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  lesson_id uuid not null references public.lessons(id) on delete cascade,
  kind text not null check (kind in ('video', 'exercise', 'perfect')),
  earned_on date not null,
  created_at timestamptz not null default now(),
  primary key (user_id, lesson_id, kind, earned_on)
);
create index if not exists lesson_cups_user_course_idx on public.lesson_cups (user_id, course_id);

create table if not exists public.streak_recoveries (
  user_id uuid not null references public.profiles(id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  missed_on date not null,
  created_at timestamptz not null default now(),
  primary key (user_id, course_id, missed_on)
);

create table if not exists public.course_certificates (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  user_id uuid not null references public.profiles(id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  student_name text not null,
  course_title text not null,
  streak_days int not null,
  refund_status text not null default 'pending' check (refund_status in ('pending', 'contacted', 'refunded')),
  issued_at timestamptz not null default now(),
  unique (user_id, course_id)
);

create table if not exists public.drive_videos (
  file_id text primary key,
  duration_seconds int not null,
  checked_at timestamptz not null default now()
);

alter table public.lesson_study enable row level security;
alter table public.lesson_cups enable row level security;
alter table public.streak_recoveries enable row level security;
alter table public.course_certificates enable row level security;
alter table public.drive_videos enable row level security;

drop policy if exists "users read own lesson study" on public.lesson_study;
create policy "users read own lesson study" on public.lesson_study for select using (auth.uid() = user_id);

drop policy if exists "users read own lesson cups" on public.lesson_cups;
create policy "users read own lesson cups" on public.lesson_cups for select using (auth.uid() = user_id);

drop policy if exists "users read own streak recoveries" on public.streak_recoveries;
create policy "users read own streak recoveries" on public.streak_recoveries for select using (auth.uid() = user_id);

drop policy if exists "users read own certificates" on public.course_certificates;
create policy "users read own certificates" on public.course_certificates for select using (auth.uid() = user_id);
