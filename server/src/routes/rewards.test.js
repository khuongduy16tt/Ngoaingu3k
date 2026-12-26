import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { addDays, vnDay } from '../lib/studyRewards.js';

const USER = '00000000-0000-4000-8000-000000000001';
const COURSE = '00000000-0000-4000-8000-0000000000c1';
const LESSON_1 = '00000000-0000-4000-8000-0000000000a1';
const LESSON_2 = '00000000-0000-4000-8000-0000000000a2';

// Bản Supabase thu nhỏ trong bộ nhớ: đủ các lệnh mà routes/rewards.js dùng.
const db = vi.hoisted(() => ({ tables: {}, missing: false, viewer: null, seq: 0 }));

vi.mock('../config/supabase.js', () => {
  function from(table) {
    const filters = [];
    let action = null;
    let single = false;
    let order = null;
    let limit = Infinity;
    const query = {
      select: () => query,
      eq: (key, value) => (filters.push((row) => row[key] === value), query),
      not: (key) => (filters.push((row) => row[key] != null), query),
      order: (key, options) => ((order = order || { key, asc: options?.ascending !== false }), query),
      limit: (count) => ((limit = count), query),
      range: (_from, to) => ((limit = to + 1), query),
      maybeSingle: () => ((single = true), query),
      single: () => ((single = true), query),
      upsert: (rows, options = {}) => ((action = { type: 'upsert', rows: [rows].flat(), options }), query),
      insert: (row) => ((action = { type: 'insert', rows: [row] }), query),
      update: (patch) => ((action = { type: 'update', patch }), query),
      then: (resolve, reject) => Promise.resolve(run()).then(resolve, reject)
    };
    function run() {
      if (db.missing && !['courses', 'lessons', 'orders', 'profiles'].includes(table)) {
        return { data: null, error: { code: 'PGRST205', message: 'missing' } };
      }
      const rows = (db.tables[table] ||= []);
      if (action?.type === 'upsert') {
        const keys = (action.options.onConflict || 'file_id').split(',');
        action.rows.forEach((row) => {
          const found = rows.find((item) => keys.every((key) => item[key] === row[key]));
          if (!found) rows.push({ created_at: new Date().toISOString(), ...row });
          else if (!action.options.ignoreDuplicates) Object.assign(found, row);
        });
        return { data: null, error: null };
      }
      if (action?.type === 'insert') {
        db.seq += 1;
        const row = {
          id: `00000000-0000-4000-8000-${String(db.seq).padStart(12, '0')}`,
          refund_status: 'pending',
          issued_at: new Date().toISOString(),
          ...action.rows[0]
        };
        rows.push(row);
        return { data: row, error: null };
      }
      let result = rows.filter((row) => filters.every((test) => test(row)));
      if (action?.type === 'update') result.forEach((row) => Object.assign(row, action.patch));
      if (order) result = [...result].sort((a, b) => (a[order.key] < b[order.key] ? -1 : 1) * (order.asc ? 1 : -1));
      result = result.slice(0, limit);
      return { data: single ? result[0] || null : result, error: null };
    }
    return query;
  }
  return { supabaseAdmin: { from }, isSupabaseAdminReady: () => true };
});

vi.mock('../middleware/auth.js', () => ({
  requireAuth: (req, _res, next) => ((req.user = db.viewer), next()),
  requireRole: (role) => (req, res, next) =>
    req.user.role === role ? next() : res.status(403).json({ message: 'Không đủ quyền truy cập.' })
}));

const exercise = (id) => ({ id, options: ['x', 'y'], correctAnswer: 'B' });
const lesson = (id, tabs) => ({
  id,
  video_url: 'https://drive.google.com/file/d/aaaaaaaaaaaaaaaaaaaaaaaaa/view',
  content: JSON.stringify({ tabs }),
  chapters: { course_id: COURSE }
});

let server;
let base;

beforeAll(async () => {
  const { default: router } = await import('./rewards.js');
  const app = express();
  app.use(express.json());
  app.use('/', router);
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => server.close());

beforeEach(() => {
  vi.stubEnv('GOOGLE_SHEETS_WEBHOOK_URL', '');
  const lessons = [
    lesson(LESSON_1, [{ id: 'a', exercises: [exercise('1')] }, { id: 'b', exercises: [exercise('2')] }]),
    lesson(LESSON_2, [{ id: 'a', exercises: [exercise('1')] }])
  ];
  db.missing = false;
  db.viewer = { id: USER, role: 'student' };
  db.tables = {
    lessons,
    courses: [{ id: COURSE, title: 'HSK 1', chapters: [{ lessons }] }],
    orders: [{ id: 'o', user_id: USER, course_id: COURSE, status: 'paid' }],
    profiles: [{ id: USER, full_name: 'Nguyễn An', phone: '0900000000' }],
    drive_videos: [{ file_id: 'aaaaaaaaaaaaaaaaaaaaaaaaa', duration_seconds: 100 }]
  };
});

async function api(method, path, body) {
  const response = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body)
  });
  return { status: response.status, body: await response.json() };
}

describe('/api/rewards', () => {
  it('chấm từng tab, đủ mọi tab mới có cúp', async () => {
    const first = await api('POST', '/exercise', { lessonId: LESSON_1, tabId: 'a', answers: { 1: 'B' } });
    expect(first.body.lessons[LESSON_1].cups).toEqual([]);
    const second = await api('POST', '/exercise', { lessonId: LESSON_1, tabId: 'b', answers: { 2: 'B' } });
    expect(second.body.lessons[LESSON_1].cups.sort()).toEqual(['exercise', 'perfect']);
    expect(second.body.streak).toMatchObject({ current: 1, todayCups: 2 });
  });

  it('không tự nâng điểm được bằng cách gửi sai đáp án', async () => {
    const result = await api('POST', '/exercise', { lessonId: LESSON_2, tabId: 'a', answers: { 1: 'A' }, score: 99 });
    expect(result.body.lessons[LESSON_2].cups).toEqual([]);
  });

  it('gửi báo xem dồn dập không cộng thêm giờ; xem đủ 90% thì có cúp', async () => {
    await api('POST', '/watch', { lessonId: LESSON_1 });
    for (let i = 0; i < 5; i += 1) await api('POST', '/watch', { lessonId: LESSON_1 });
    const row = db.tables.lesson_study[0];
    expect(row.watched_seconds).toBeLessThan(5);

    // Mở thêm bài thứ hai cùng lúc: giờ chỉ tính cho một bài.
    row.last_ping_at = new Date(Date.now() - 20000).toISOString();
    await api('POST', '/watch', { lessonId: LESSON_2 });
    const after = await api('POST', '/watch', { lessonId: LESSON_1 });
    expect(after.body.watchedSeconds).toBeLessThan(5);

    row.watched_seconds = 80;
    db.tables.lesson_study.forEach((item) => {
      item.last_ping_at = new Date(Date.now() - 20000).toISOString();
    });
    const done = await api('POST', '/watch', { lessonId: LESSON_1 });
    expect(done.body).toMatchObject({ earned: true, requiredSeconds: 90 });
    expect(done.body.summary.lessons[LESSON_1].cups).toEqual(['video']);
  });

  it('xem tiếp sau khi tạm dừng thì không cộng khoảng nghỉ; trả về cả độ dài video', async () => {
    await api('POST', '/watch', { lessonId: LESSON_1, resumed: true });
    const row = db.tables.lesson_study[0];
    row.watched_seconds = 10;
    row.last_ping_at = new Date(Date.now() - 20000).toISOString();
    const resumed = await api('POST', '/watch', { lessonId: LESSON_1, resumed: true });
    expect(resumed.body).toMatchObject({ watchedSeconds: 10, requiredSeconds: 90, durationSeconds: 100 });

    row.last_ping_at = new Date(Date.now() - 20000).toISOString();
    expect((await api('POST', '/watch', { lessonId: LESSON_1 })).body.watchedSeconds).toBe(30);
    expect((await api('GET', `/watch/${LESSON_1}`)).body.durationSeconds).toBe(100);
  });

  it('nghỉ một ngày thì khôi phục được, chỉ trong số lượt còn lại', async () => {
    const day = addDays(vnDay(), -2);
    db.tables.lesson_cups = ['video', 'exercise'].map((kind) => ({
      user_id: USER, course_id: COURSE, lesson_id: LESSON_1, kind, earned_on: day
    }));
    const recovered = await api('POST', '/recover', { courseId: COURSE });
    expect(recovered.body.streak).toMatchObject({ current: 1, recoveriesLeft: 2 });
    expect((await api('POST', '/recover', { courseId: COURSE })).status).toBe(409);
  });

  it('đủ cúp và chuỗi thì cấp đúng một chứng chỉ, admin thấy và đổi trạng thái', async () => {
    const cups = [LESSON_1, LESSON_2].flatMap((lessonId, index) =>
      ['video', 'exercise'].map((kind) => ({
        user_id: USER, course_id: COURSE, lesson_id: lessonId, kind, earned_on: addDays(vnDay(), index - 1)
      }))
    );
    db.tables.lesson_cups = cups.slice(0, 3);
    expect((await api('GET', `/courses/${COURSE}`)).body.certificate).toBeNull();

    db.tables.lesson_cups = cups;
    const { certificate } = (await api('GET', `/courses/${COURSE}`)).body;
    expect(certificate).toMatchObject({ studentName: 'Nguyễn An', streakDays: 2, refundStatus: 'pending' });
    await api('GET', `/courses/${COURSE}`);
    expect(db.tables.course_certificates).toHaveLength(1);

    expect((await api('GET', '/certificates')).status).toBe(403);
    db.viewer = { id: 'admin', role: 'admin' };
    expect((await api('GET', '/certificates')).body.data).toHaveLength(1);
    const changed = await api('PATCH', `/certificates/${certificate.id}`, { refundStatus: 'refunded' });
    expect(changed.body.data.refundStatus).toBe('refunded');
  });

  it('chưa mua khóa hoặc chưa tạo bảng thì báo chưa bật', async () => {
    db.missing = true;
    expect((await api('GET', `/courses/${COURSE}`)).body).toEqual({ enabled: false });
    db.missing = false;
    db.viewer = { id: '00000000-0000-4000-8000-000000000009', role: 'student' };
    expect((await api('POST', '/exercise', { lessonId: LESSON_1, tabId: 'a' })).body).toEqual({ enabled: false });
  });
});
