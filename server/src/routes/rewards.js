import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { supabaseAdmin, isSupabaseAdminReady } from '../config/supabase.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { fetchDriveVideoSeconds, getDriveFileId } from '../lib/driveVideo.js';
import {
  CUPS_PER_DAY,
  computeStreak,
  getCourseCompletion,
  getExerciseCups,
  getGradableTabs,
  getLessonVideoUrl,
  getRequiredStreak,
  getRequiredWatchSeconds,
  getWatchCredit,
  gradeTab,
  vnDay
} from '../lib/studyRewards.js';

const router = Router();
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REFUND_STATUSES = ['pending', 'contacted', 'refunded'];
const PAGE_SIZE = 1000;

// Nội dung khóa (cả ngân hàng câu hỏi) nặng mà ít đổi, trong khi học viên báo
// thời gian xem 20 giây một lần: nhớ bản rút gọn vài phút.
const COURSE_TTL_MS = 5 * 60 * 1000;
const courseCache = new Map();
const lessonCourseIds = new Map();
const paidCache = new Map();
const videoSeconds = new Map();

function unwrap({ data, error }) {
  if (error) throw error;
  return data;
}

// Chưa chạy supabase/study-rewards-migration.sql.
function isMissingTable(error) {
  return ['42P01', 'PGRST205'].includes(error?.code);
}

/** Bọc handler: thiếu bảng thì báo "chưa bật" để giao diện ẩn cả phần này. */
function handle(work) {
  return async (req, res) => {
    if (!isSupabaseAdminReady()) return res.json({ enabled: false });
    try {
      return await work(req, res);
    } catch (error) {
      if (isMissingTable(error)) return res.json({ enabled: false });
      console.error(`[${req.method} /api/rewards${req.path}]`, error.message);
      return res.status(500).json({ message: 'Chưa ghi nhận được kết quả học. Vui lòng thử lại.' });
    }
  };
}

async function loadCourse(courseId) {
  const cached = courseCache.get(courseId);
  if (cached && cached.expiresAt > Date.now()) return cached.course;

  const row = unwrap(
    await supabaseAdmin
      .from('courses')
      .select('*, chapters(lessons(id, title, video_url, content))')
      .eq('id', courseId)
      .maybeSingle()
  );
  if (!row) return null;

  const lessons = (row.chapters || []).flatMap((chapter) => chapter.lessons || []).map((lesson) => {
    const tabs = getGradableTabs(lesson.content);
    const videoUrl = getLessonVideoUrl(lesson);
    lessonCourseIds.set(lesson.id, row.id);
    return {
      id: lesson.id,
      tabs,
      fileId: getDriveFileId(videoUrl),
      hasVideo: Boolean(videoUrl),
      hasExercise: tabs.length > 0
    };
  });
  const course = { id: row.id, title: row.title, packageMonths: row.package_duration_months, lessons };
  courseCache.set(courseId, { course, expiresAt: Date.now() + COURSE_TTL_MS });
  return course;
}

async function findCourseId(lessonId) {
  if (lessonCourseIds.has(lessonId)) return lessonCourseIds.get(lessonId);
  const row = unwrap(
    await supabaseAdmin.from('lessons').select('chapters!inner(course_id)').eq('id', lessonId).maybeSingle()
  );
  return row?.chapters?.course_id || '';
}

// Chỉ học viên đã thanh toán khóa mới tích cúp (chương trình hoàn học phí).
async function hasPaid(userId, courseId) {
  const key = `${userId}:${courseId}`;
  if ((paidCache.get(key) || 0) > Date.now()) return true;
  const rows = unwrap(
    await supabaseAdmin
      .from('orders')
      .select('id')
      .eq('user_id', userId)
      .eq('course_id', courseId)
      .eq('status', 'paid')
      .limit(1)
  );
  if (rows.length) paidCache.set(key, Date.now() + COURSE_TTL_MS);
  return rows.length > 0;
}

async function getVideoSeconds(fileId) {
  if (!fileId) return 0;
  if (videoSeconds.has(fileId)) return videoSeconds.get(fileId);
  const saved = unwrap(
    await supabaseAdmin.from('drive_videos').select('duration_seconds').eq('file_id', fileId).maybeSingle()
  );
  const seconds = saved?.duration_seconds || (await fetchDriveVideoSeconds(fileId));
  if (seconds) {
    videoSeconds.set(fileId, seconds);
    if (!saved) {
      unwrap(await supabaseAdmin.from('drive_videos').upsert({ file_id: fileId, duration_seconds: seconds }));
    }
  }
  return seconds;
}

// Supabase trả tối đa 1000 dòng một lượt; học đủ khóa dài có thể vượt mức này.
async function loadCups(userId, courseId) {
  const rows = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const page = unwrap(
      await supabaseAdmin
        .from('lesson_cups')
        .select('lesson_id, kind, earned_on')
        .eq('user_id', userId)
        .eq('course_id', courseId)
        .order('earned_on')
        .order('lesson_id')
        .order('kind')
        .range(from, from + PAGE_SIZE - 1)
    );
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

/** Báo về Google Sheet của công ty; lỗi thì thôi vì bảng quản trị vẫn có dòng này. */
async function notifyRefund(profile, certificate) {
  const webhookUrl = process.env.GOOGLE_SHEETS_WEBHOOK_URL;
  if (!webhookUrl) return;
  try {
    const response = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: certificate.student_name,
        phone: profile?.phone || '',
        email: profile?.email || '',
        program: /hsk/i.test(certificate.course_title) ? 'HSK' : 'IELTS',
        needs: `Hoàn thành ${certificate.course_title}, chuỗi ${certificate.streak_days} ngày, chứng chỉ ${certificate.code}. Liên hệ hoàn học phí.`,
        source: 'Hoàn học phí',
        submittedAt: certificate.issued_at
      }),
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw new Error(`Webhook responded with ${response.status}`);
  } catch (error) {
    console.error('[rewards notifyRefund]', error.message);
  }
}

async function issueCertificate(userId, course, streakDays) {
  const profile = unwrap(
    await supabaseAdmin.from('profiles').select('full_name, email, phone').eq('id', userId).maybeSingle()
  );
  const { data, error } = await supabaseAdmin
    .from('course_certificates')
    .insert({
      code: `NN3K-${randomBytes(4).toString('hex').toUpperCase()}`,
      user_id: userId,
      course_id: course.id,
      student_name: profile?.full_name || profile?.email || 'Học viên',
      course_title: course.title,
      streak_days: streakDays
    })
    .select('*')
    .single();
  // 23505: hai yêu cầu cùng lúc, bên kia đã cấp (và đã báo) rồi.
  if (error?.code === '23505') return loadCertificate(userId, course.id);
  if (error) throw error;
  await notifyRefund(profile, data);
  return data;
}

async function loadCertificate(userId, courseId) {
  return unwrap(
    await supabaseAdmin
      .from('course_certificates')
      .select('*')
      .eq('user_id', userId)
      .eq('course_id', courseId)
      .maybeSingle()
  );
}

function toCertificate(row) {
  return row
    ? {
        id: row.id,
        code: row.code,
        courseId: row.course_id,
        studentName: row.student_name,
        courseTitle: row.course_title,
        streakDays: row.streak_days,
        refundStatus: row.refund_status,
        issuedAt: row.issued_at
      }
    : null;
}

/** Toàn bộ cúp + chuỗi + chứng chỉ của học viên trong một khóa; đủ điều kiện thì cấp luôn. */
async function buildSummary(userId, course) {
  const [cups, recoveries, savedCertificate] = await Promise.all([
    loadCups(userId, course.id),
    supabaseAdmin
      .from('streak_recoveries')
      .select('missed_on, created_at')
      .eq('user_id', userId)
      .eq('course_id', course.id)
      .then(unwrap),
    loadCertificate(userId, course.id)
  ]);

  const earned = new Map();
  cups.forEach((cup) => {
    if (!earned.has(cup.lesson_id)) earned.set(cup.lesson_id, new Set());
    earned.get(cup.lesson_id).add(cup.kind);
  });

  const studyLessons = course.lessons.filter((lesson) => lesson.hasVideo || lesson.hasExercise);
  const streak = computeStreak(cups.map((cup) => cup.earned_on), recoveries);
  const completion = getCourseCompletion(studyLessons, earned);
  const requiredStreak = getRequiredStreak(studyLessons.length, course.packageMonths);
  const certificate =
    savedCertificate ||
    (completion.complete && streak.best >= requiredStreak
      ? await issueCertificate(userId, course, streak.best)
      : null);

  return {
    enabled: true,
    courseId: course.id,
    cupsPerDay: CUPS_PER_DAY,
    lessons: Object.fromEntries(
      studyLessons.map((lesson) => [
        lesson.id,
        {
          max: (lesson.hasVideo ? 1 : 0) + (lesson.hasExercise ? 2 : 0),
          hasVideo: lesson.hasVideo,
          hasExercise: lesson.hasExercise,
          cups: [...(earned.get(lesson.id) || [])]
        }
      ])
    ),
    streak: { ...streak, recoverableDays: streak.recoverableDays.length },
    requiredStreak,
    completion,
    certificate: toCertificate(certificate)
  };
}

async function addCups(userId, courseId, lessonId, kinds) {
  if (!kinds.length) return;
  const earnedOn = vnDay();
  unwrap(
    await supabaseAdmin.from('lesson_cups').upsert(
      kinds.map((kind) => ({
        user_id: userId,
        course_id: courseId,
        lesson_id: lessonId,
        kind,
        earned_on: earnedOn
      })),
      { onConflict: 'user_id,lesson_id,kind,earned_on', ignoreDuplicates: true }
    )
  );
}

/** Kiểm quyền và nạp bài + dòng học dở; tự trả lỗi/"chưa bật" và trả null khi không hợp lệ. */
async function loadLessonContext(req, res) {
  const lessonId = String(req.body?.lessonId || '');
  if (!UUID_PATTERN.test(lessonId)) {
    res.status(400).json({ message: 'Bài học không hợp lệ.' });
    return null;
  }
  const courseId = await findCourseId(lessonId);
  const [course, paid] = courseId
    ? await Promise.all([loadCourse(courseId), hasPaid(req.user.id, courseId)])
    : [null, false];
  const lesson = course?.lessons.find((item) => item.id === lessonId);
  if (!lesson || !paid || req.user.role !== 'student') {
    res.json({ enabled: false });
    return null;
  }
  const study = unwrap(
    await supabaseAdmin
      .from('lesson_study')
      .select('*')
      .eq('user_id', req.user.id)
      .eq('lesson_id', lessonId)
      .maybeSingle()
  );
  return { course, lesson, study };
}

async function saveStudy(userId, lessonId, patch) {
  unwrap(
    await supabaseAdmin
      .from('lesson_study')
      .upsert({ user_id: userId, lesson_id: lessonId, ...patch }, { onConflict: 'user_id,lesson_id' })
  );
}

// ── Học viên ──────────────────────────────────────────────────────────────

/** GET /api/rewards/courses/:courseId — cúp, chuỗi, chứng chỉ của khóa. */
router.get('/courses/:courseId', requireAuth, handle(async (req, res) => {
  const { courseId } = req.params;
  if (!UUID_PATTERN.test(courseId) || req.user.role !== 'student') return res.json({ enabled: false });
  if (!(await hasPaid(req.user.id, courseId))) return res.json({ enabled: false });
  const course = await loadCourse(courseId);
  return res.json(course ? await buildSummary(req.user.id, course) : { enabled: false });
}));

/** GET /api/rewards/watch/:lessonId — đã xem bao lâu, cần xem bao lâu. */
router.get('/watch/:lessonId', requireAuth, handle(async (req, res) => {
  const context = await loadLessonContext({ user: req.user, body: { lessonId: req.params.lessonId } }, res);
  if (!context) return undefined;
  const { lesson, study } = context;
  if (!lesson.hasVideo) return res.json({ enabled: false });
  const duration = await getVideoSeconds(lesson.fileId);
  return res.json({
    enabled: true,
    watchedSeconds: study?.watched_seconds || 0,
    requiredSeconds: getRequiredWatchSeconds(duration),
    durationSeconds: duration
  });
}));

/**
 * POST /api/rewards/watch { lessonId, resumed } — báo "đang xem"; máy chủ tự tính giờ.
 * `resumed`: vừa bắt đầu hoặc vừa xem tiếp, không cộng khoảng nghỉ trước đó.
 */
router.post('/watch', requireAuth, handle(async (req, res) => {
  const context = await loadLessonContext(req, res);
  if (!context) return undefined;
  const { course, lesson, study } = context;
  if (!lesson.hasVideo) return res.json({ enabled: false });

  const now = new Date();
  // Lấy lần báo gần nhất ở BẤT KỲ bài nào: mở nhiều video cùng lúc không được
  // cộng giờ nhiều lần.
  const [latest, duration] = await Promise.all([
    supabaseAdmin
      .from('lesson_study')
      .select('lesson_id, last_ping_at')
      .eq('user_id', req.user.id)
      .not('last_ping_at', 'is', null)
      .order('last_ping_at', { ascending: false })
      .limit(1)
      .maybeSingle()
      .then(unwrap),
    getVideoSeconds(lesson.fileId)
  ]);
  const requiredSeconds = getRequiredWatchSeconds(duration);
  const watched = (study?.watched_seconds || 0) + (req.body?.resumed ? 0 : getWatchCredit(latest?.last_ping_at, now));
  const earned = watched >= requiredSeconds;

  if (earned) await addCups(req.user.id, course.id, lesson.id, ['video']);
  await saveStudy(req.user.id, lesson.id, {
    // Đủ cúp thì đếm lại từ đầu, để hôm khác xem lại vẫn được tính cho ngày đó.
    watched_seconds: earned ? 0 : watched,
    last_ping_at: now.toISOString()
  });

  return res.json({
    enabled: true,
    earned,
    watchedSeconds: earned ? requiredSeconds : watched,
    requiredSeconds,
    durationSeconds: duration,
    ...(earned ? { summary: await buildSummary(req.user.id, course) } : {})
  });
}));

/** POST /api/rewards/exercise { lessonId, tabId, answers } — máy chủ tự chấm. */
router.post('/exercise', requireAuth, handle(async (req, res) => {
  const context = await loadLessonContext(req, res);
  if (!context) return undefined;
  const { course, lesson, study } = context;
  const tab = lesson.tabs.find((item) => item.id === String(req.body?.tabId || ''));
  if (!tab) return res.json(await buildSummary(req.user.id, course));

  const score = gradeTab(tab, req.body?.answers);
  const today = vnDay();
  const best = { ...(study?.best_scores || {}) };
  const before = getExerciseCups(lesson.tabs, best);
  best[tab.id] = Math.max(Number(best[tab.id]) || 0, score);
  const dayScores = study?.day_scores?.day === today ? { ...study.day_scores.scores } : {};
  dayScores[tab.id] = Math.max(Number(dayScores[tab.id]) || 0, score);

  // Cúp mới của bài (cộng dồn nhiều ngày), hoặc làm lại trọn bài trong hôm nay.
  const kinds = new Set([
    ...getExerciseCups(lesson.tabs, best).filter((kind) => !before.includes(kind)),
    ...getExerciseCups(lesson.tabs, dayScores)
  ]);
  // Ghi cúp trước: nếu hỏng giữa chừng thì lần gửi lại vẫn còn được cộng.
  await addCups(req.user.id, course.id, lesson.id, [...kinds]);
  await saveStudy(req.user.id, lesson.id, {
    best_scores: best,
    day_scores: { day: today, scores: dayScores }
  });
  return res.json(await buildSummary(req.user.id, course));
}));

/** POST /api/rewards/recover { courseId } — lấp khoảng nghỉ gần nhất. */
router.post('/recover', requireAuth, handle(async (req, res) => {
  const courseId = String(req.body?.courseId || '');
  if (!UUID_PATTERN.test(courseId) || req.user.role !== 'student' || !(await hasPaid(req.user.id, courseId))) {
    return res.status(403).json({ message: 'Bạn chưa có khóa học này.' });
  }
  const course = await loadCourse(courseId);
  const [cups, recoveries] = await Promise.all([
    loadCups(req.user.id, courseId),
    supabaseAdmin
      .from('streak_recoveries')
      .select('missed_on, created_at')
      .eq('user_id', req.user.id)
      .eq('course_id', courseId)
      .then(unwrap)
  ]);
  const { recoverableDays } = computeStreak(cups.map((cup) => cup.earned_on), recoveries);
  if (!recoverableDays.length) {
    return res.status(409).json({ message: 'Không còn đủ lượt khôi phục cho những ngày đã nghỉ.' });
  }
  unwrap(
    await supabaseAdmin.from('streak_recoveries').upsert(
      recoverableDays.map((day) => ({ user_id: req.user.id, course_id: courseId, missed_on: day })),
      { onConflict: 'user_id,course_id,missed_on', ignoreDuplicates: true }
    )
  );
  return res.json(await buildSummary(req.user.id, course));
}));

// ── Quản trị ──────────────────────────────────────────────────────────────

router.get('/certificates', requireAuth, requireRole('admin'), handle(async (_req, res) => {
  const rows = unwrap(
    await supabaseAdmin
      .from('course_certificates')
      .select('*, profiles(email, phone)')
      .order('issued_at', { ascending: false })
  );
  return res.json({
    enabled: true,
    data: rows.map((row) => ({
      ...toCertificate(row),
      email: row.profiles?.email || '',
      phone: row.profiles?.phone || ''
    }))
  });
}));

router.patch('/certificates/:id', requireAuth, requireRole('admin'), handle(async (req, res) => {
  const status = String(req.body?.refundStatus || '');
  if (!UUID_PATTERN.test(req.params.id) || !REFUND_STATUSES.includes(status)) {
    return res.status(400).json({ message: 'Trạng thái không hợp lệ.' });
  }
  const row = unwrap(
    await supabaseAdmin
      .from('course_certificates')
      .update({ refund_status: status })
      .eq('id', req.params.id)
      .select('*')
      .maybeSingle()
  );
  return row
    ? res.json({ enabled: true, data: toCertificate(row) })
    : res.status(404).json({ message: 'Không tìm thấy chứng chỉ.' });
}));

export default router;
