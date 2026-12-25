import { Router } from 'express';
import { randomUUID } from 'crypto';
import { supabaseAdmin, isSupabaseAdminReady } from '../config/supabase.js';
import { mockCourses } from '../data/mock.js';
import { readOptionalUser, requireAuth, requireRole } from '../middleware/auth.js';
import {
  checkReorderAccess,
  collectReorderIds,
  parseReorderMoves
} from '../lib/lessonReorder.js';
import {
  checkChapterReorderAccess,
  collectChapterIds,
  parseChapterMoves
} from '../lib/chapterReorder.js';

const router = Router();
const LESSON_CONTENT_VERSION = 'ngoaingu3k.lesson.v1';

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    String(value || '')
  );
}

function sortByPosition(rows) {
  return (Array.isArray(rows) ? [...rows] : []).sort(
    (a, b) => Number(a?.position ?? 0) - Number(b?.position ?? 0)
  );
}

function parseStoredContent(content) {
  if (!content) return {};
  if (typeof content === 'string') {
    try {
      return JSON.parse(content) || {};
    } catch {
      return {};
    }
  }
  return typeof content === 'object' ? content : {};
}

// Bỏ mảng câu hỏi khỏi content nhưng giữ nguyên mọi metadata nhẹ (video, ghi
// chú, tab, dạng bài) để client normalize y như cũ. Số câu được tính sẵn ở đây
// vì client suy ra số câu từ chính mảng vừa bị bỏ.
function stripLessonQuestions(lesson) {
  const content = parseStoredContent(lesson?.content);
  const tabs = Array.isArray(content.tabs) ? content.tabs : [];
  const looseExercises = Array.isArray(content.exercises) ? content.exercises : [];

  const slimTabs = tabs.map((tab) => {
    const exercises = Array.isArray(tab?.exercises) ? tab.exercises : [];
    const { exercises: _dropped, ...rest } = tab || {};
    return { ...rest, exercises: [], questionCount: exercises.length };
  });

  const questionCount =
    Number(content.questionCount) ||
    looseExercises.length + slimTabs.reduce((total, tab) => total + tab.questionCount, 0);

  return {
    ...lesson,
    content: { ...content, tabs: slimTabs, exercises: [], questionCount }
  };
}

// Thuộc tính của tab được giữ khi bài đang khóa: chỉ đủ để vẽ tên tab, không
// mang link video/âm thanh hay câu hỏi.
const LOCKED_TAB_KEYS = ['id', 'title', 'label', 'type', 'kind'];

/**
 * Bài chưa được quyền xem: bỏ link video và toàn bộ nội dung học, chỉ giữ tên
 * bài và vài con số để trang khóa học vẫn vẽ được danh sách bài.
 */
function lockLesson(lesson) {
  const content = parseStoredContent(lesson?.content);
  const tabs = Array.isArray(content.tabs) ? content.tabs : [];
  const slimTabs = tabs.map((tab) => {
    const kept = Object.fromEntries(
      LOCKED_TAB_KEYS.filter((key) => tab?.[key] !== undefined).map((key) => [key, tab[key]])
    );
    const exercises = Array.isArray(tab?.exercises) ? tab.exercises : [];
    return { ...kept, exercises: [], questionCount: Number(tab?.questionCount) || exercises.length };
  });
  const looseExercises = Array.isArray(content.exercises) ? content.exercises : [];
  const questionCount =
    Number(content.questionCount) ||
    looseExercises.length + slimTabs.reduce((total, tab) => total + tab.questionCount, 0);

  return {
    id: lesson.id,
    chapter_id: lesson.chapter_id,
    title: lesson.title,
    position: lesson.position,
    is_preview: lesson.is_preview,
    video_url: '',
    locked: true,
    content: {
      version: content.version,
      ...(slimTabs.length ? { tabs: slimTabs } : {}),
      lessonNumber: content.lessonNumber || '',
      exerciseType: content.exerciseType || '',
      videoTitle: content.videoTitle || '',
      questionCount,
      exercises: []
    }
  };
}

/**
 * Người xem được học những gì của khóa này.
 * - full: cả khóa (giáo viên/admin, khóa miễn phí, đã thanh toán).
 * - assignedTitles: tên các bài được giáo viên giao riêng cho email này.
 */
export async function loadLessonAccess(course, viewer) {
  if (!viewer) {
    return { full: false, assignedTitles: new Set() };
  }

  if (viewer.role === 'admin' || viewer.role === 'teacher' || course.teacher_id === viewer.id) {
    return { full: true, assignedTitles: new Set() };
  }

  const { data: paidOrders } = await supabaseAdmin
    .from('orders')
    .select('id')
    .eq('user_id', viewer.id)
    .eq('course_id', course.id)
    .eq('status', 'paid')
    .limit(1);

  if (paidOrders?.length) {
    return { full: true, assignedTitles: new Set() };
  }

  const email = String(viewer.email || '').toLowerCase();
  if (!email) {
    return { full: false, assignedTitles: new Set() };
  }

  const { data: assignments } = await supabaseAdmin
    .from('lesson_assignments')
    .select('lesson_title, lesson_assignment_recipients!inner(student_email)')
    .in('course_key', [course.id, course.slug].filter(Boolean))
    .ilike('lesson_assignment_recipients.student_email', email);

  return {
    full: false,
    assignedTitles: new Set((assignments || []).map((row) => row.lesson_title))
  };
}

function createCourseSlug(title) {
  return String(title || 'khoa-hoc')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase() || 'khoa-hoc';
}

function normalizeNumber(value, fallback = 0) {
  const normalized = Number(value);
  return Number.isFinite(normalized) ? normalized : fallback;
}

// Unlike normalizeNumber, an empty/invalid value here means "unlimited"
// (NULL in the DB) rather than 0 — 0 buổi/0 tháng would be a nonsensical
// package, so there's no real fallback value to coerce to.
function normalizeNullableNumber(value) {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  const normalized = Math.round(Number(value));
  return Number.isFinite(normalized) && normalized > 0 ? normalized : null;
}

function buildCoursePayload(course, teacherId) {
  const title = String(course?.title || '').trim();

  return {
    slug: createCourseSlug(course?.slug || title),
    title,
    description: course?.summary || course?.description || '',
    price: normalizeNumber(course?.priceValue ?? course?.price, 0),
    status: course?.status || 'draft',
    teacher_id: teacherId,
    banner_url: course?.bannerUrl || course?.banner_url || null,
    package_total_sessions: normalizeNullableNumber(course?.packageTotalSessions ?? course?.package_total_sessions),
    package_duration_months: normalizeNullableNumber(course?.packageDurationMonths ?? course?.package_duration_months)
  };
}

function buildLessonContent(lesson, position) {
  // Chủ đề dùng model tab thì `exercises` phẳng được gộp lại từ các tab bài tập,
  // để questionCount và các bản đọc theo model cũ vẫn đúng.
  const tabs = Array.isArray(lesson?.tabs) ? lesson.tabs : [];
  const exercises = tabs.length
    ? flattenLessonTabExercises(tabs)
    : Array.isArray(lesson?.exercises)
      ? lesson.exercises
      : Array.isArray(lesson?.questions)
        ? lesson.questions
        : [];

  return {
    version: LESSON_CONTENT_VERSION,
    ...(tabs.length ? { tabs } : {}),
    videoUrl: lesson?.videoUrl || lesson?.video_url || '',
    videoEmbedUrl: lesson?.videoEmbedUrl || '',
    note: lesson?.note || '',
    lessonNumber: lesson?.lessonNumber || String(position),
    exerciseType: lesson?.exerciseType || lesson?.type || 'Bài học',
    questionCount: normalizeNumber(lesson?.questionCount ?? exercises.length, exercises.length),
    sourceSheet: lesson?.sourceSheet || '',
    videoTitle: lesson?.videoTitle || lesson?.title || '',
    audioName: lesson?.audioName || '',
    audioUrl: lesson?.audioUrl || '',
    imageName: lesson?.imageName || '',
    imageUrl: lesson?.imageUrl || '',
    // Bài luyện đọc / bảng phiên âm (import HSK) — giữ lại khi giáo viên đăng lại.
    readingItems: Array.isArray(lesson?.readingItems) ? lesson.readingItems : [],
    pinyinTable: lesson?.pinyinTable || '',
    exercises
  };
}

function parseLessonContent(content) {
  if (!content) {
    return {};
  }

  if (typeof content === 'object') {
    return content;
  }

  if (typeof content !== 'string') {
    return {};
  }

  try {
    const parsed = JSON.parse(content);
    if (typeof parsed === 'string') {
      return parseLessonContent(parsed);
    }
    return parsed && typeof parsed === 'object' ? parsed : { content };
  } catch {
    return { content };
  }
}

function getLessonExercises(lesson) {
  return Array.isArray(lesson?.exercises)
    ? lesson.exercises
    : Array.isArray(lesson?.questions)
      ? lesson.questions
      : [];
}

// Cấu trúc tab của một chủ đề: 1 tab video + N tab bài tập độc lập. Câu hỏi của
// từng tab đi qua cùng normalizeLessonQuestion như danh sách phẳng cũ.
function normalizeLessonTabs(tabs) {
  if (!Array.isArray(tabs)) {
    return [];
  }

  return tabs
    .map((tab, index) => {
      const kind = tab?.kind === 'video' ? 'video' : 'exercise';
      const base = {
        id: String(tab?.id || `lesson-tab-${index + 1}`).trim(),
        kind,
        title: String(tab?.title || (kind === 'video' ? 'Video bài học' : `Bài tập ${index + 1}`)).trim(),
        note: String(tab?.note || '').trim()
      };

      if (kind === 'video') {
        return {
          ...base,
          videoUrl: String(tab?.videoUrl || '').trim(),
          videoTitle: String(tab?.videoTitle || '').trim(),
          readingItems: Array.isArray(tab?.readingItems) ? tab.readingItems : [],
          pinyinTable: String(tab?.pinyinTable || '').trim()
        };
      }

      return {
        ...base,
        audioUrl: String(tab?.audioUrl || '').trim(),
        audioName: String(tab?.audioName || '').trim(),
        imageUrl: String(tab?.imageUrl || '').trim(),
        imageName: String(tab?.imageName || '').trim(),
        exercises: getLessonExercises(tab)
          .map(normalizeLessonQuestion)
          .filter((question) => question.prompt)
      };
    })
    .filter((tab) => tab.title);
}

function flattenLessonTabExercises(tabs) {
  return (Array.isArray(tabs) ? tabs : [])
    .filter((tab) => tab?.kind !== 'video')
    .flatMap((tab) => (Array.isArray(tab?.exercises) ? tab.exercises : []));
}

const OPTION_LABELS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

function normalizeLessonQuestionOption(option, index) {
  if (option && typeof option === 'object') {
    return {
      label: String(option.label || OPTION_LABELS[index] || index + 1).trim().toUpperCase(),
      text: String(option.text || option.value || option.label || '').trim()
    };
  }

  return {
    label: OPTION_LABELS[index] || String(index + 1),
    text: String(option || '').trim()
  };
}

function normalizeCorrectAnswer(answer, options) {
  const rawAnswer = String(answer || '').trim();
  const normalizedAnswer = rawAnswer.toUpperCase();
  const byLabel = options.find((option) => option.label.toUpperCase() === normalizedAnswer);

  if (byLabel) {
    return byLabel.label;
  }

  const byText = options.find((option) => option.text.toLowerCase() === rawAnswer.toLowerCase());
  return byText?.label || rawAnswer;
}

// Giữ đồng bộ với LESSON_QUESTION_TYPES ở client/src/lib/lessonQuestions.js.
const LESSON_QUESTION_TYPES = [
  'multiple_choice',
  'true_false',
  'fill_blank',
  'matching',
  'listening',
  'writing',
  'reading'
];

function normalizeLessonQuestion(question, index) {
  const type = LESSON_QUESTION_TYPES.includes(question?.type) ? question.type : 'multiple_choice';
  const options = Array.isArray(question?.options)
    ? question.options.map(normalizeLessonQuestionOption).filter((option) => option.text)
    : [];
  const prompt = String(question?.prompt || question?.question || '').trim();
  const correctAnswer =
    type === 'true_false'
      ? (question?.correctAnswer === 'false' ? 'false' : 'true')
      : normalizeCorrectAnswer(question?.correctAnswer || question?.answer || '', options);
  const pairs = Array.isArray(question?.pairs)
    ? question.pairs
        .map((pair) => ({
          left: String(pair?.left ?? pair?.term ?? '').trim(),
          right: String(pair?.right ?? pair?.answer ?? '').trim()
        }))
        .filter((pair) => pair.left && pair.right)
    : [];
  const acceptedAnswers = Array.isArray(question?.acceptedAnswers)
    ? question.acceptedAnswers.map((answer) => String(answer).trim()).filter(Boolean)
    : [];
  // Từ luyện đọc — giữ đồng bộ với client/src/lib/lessonQuestions.js.
  const readingWords = Array.isArray(question?.readingWords)
    ? question.readingWords
        .map((word) => ({
          text: String(word?.text ?? word ?? '').trim(),
          pinyin: String(word?.pinyin ?? '').trim(),
          meaning: String(word?.meaning ?? '').trim()
        }))
        .filter((word) => word.text)
    : [];

  return {
    id: String(question?.id || `video-question-${index + 1}`).trim(),
    type,
    prompt,
    options: type === 'multiple_choice' ? options : [],
    correctAnswer: type === 'multiple_choice' || type === 'true_false' ? correctAnswer : '',
    acceptedAnswers: type === 'fill_blank' || type === 'listening' ? acceptedAnswers : [],
    pairs: type === 'matching' ? pairs : [],
    readingWords: type === 'reading' ? readingWords : [],
    sampleAnswer: type === 'writing' ? String(question?.sampleAnswer || '').trim() : '',
    audioUrl: String(question?.audioUrl || '').trim(),
    audioName: String(question?.audioName || '').trim(),
    // Ảnh riêng của từng câu — giữ đồng bộ với client/src/lib/lessonQuestions.js.
    imageUrl: String(question?.imageUrl || '').trim(),
    imageName: String(question?.imageName || '').trim(),
    imageHanzi: String(question?.imageHanzi || '').trim(),
    // Nét chữ Hán vẽ bằng SVG thay ảnh — giữ đồng bộ với client/src/lib/strokes.js.
    strokeId: String(question?.strokeId || '').trim(),
    audioPending: Boolean(question?.audioPending),
    explanation: String(question?.explanation || question?.note || '').trim()
  };
}

function normalizeLessonRecord(savedLesson, draftLesson, position) {
  const exercises = getLessonExercises(draftLesson);

  return {
    ...draftLesson,
    id: savedLesson.id,
    databaseId: savedLesson.id,
    title: savedLesson.title,
    position: savedLesson.position,
    lessonNumber: draftLesson?.lessonNumber || String(position),
    status: savedLesson.is_preview ? 'active' : draftLesson?.status || 'active',
    videoUrl: savedLesson.video_url || draftLesson?.videoUrl || '',
    videoTitle: draftLesson?.videoTitle || savedLesson.title,
    questionCount: normalizeNumber(draftLesson?.questionCount ?? exercises.length, exercises.length),
    exercises
  };
}

function shouldRetrySerializedContent(error) {
  const message = String(error?.message || '').toLowerCase();
  return Boolean(message && (message.includes('content') || message.includes('json') || message.includes('text')));
}

async function writeLessonPayloads(payloads) {
  const selectColumns = 'id, chapter_id, title, video_url, content, position, is_preview, created_at';
  const writePayload = async (nextPayloads) => {
    if (!nextPayloads.length) {
      return { data: [], error: null };
    }

    return supabaseAdmin
      .from('lessons')
      .upsert(nextPayloads, { onConflict: 'id' })
      .select(selectColumns)
      .order('position', { ascending: true });
  };

  let result = await writePayload(payloads);

  if (result.error && payloads.some((payload) => typeof payload.content !== 'string') && shouldRetrySerializedContent(result.error)) {
    result = await writePayload(payloads.map((payload) => ({
      ...payload,
      content: typeof payload.content === 'string' ? payload.content : JSON.stringify(payload.content)
    })));
  }

  if (result.error) {
    throw result.error;
  }

  return result.data || [];
}

async function saveCourseRecord(course, user) {
  const teacherId = user.id;
  const localCourseId = course?.databaseId || course?.id;
  let existingCourseId = isUuid(localCourseId) ? localCourseId : '';
  const payload = buildCoursePayload(course, teacherId);

  if (existingCourseId) {
    const { data: existingCourse, error } = await supabaseAdmin
      .from('courses')
      .select('id, teacher_id')
      .eq('id', existingCourseId)
      .maybeSingle();

    if (error) {
      throw error;
    }

    if (existingCourse?.teacher_id && existingCourse.teacher_id !== teacherId && user.role !== 'admin') {
      throw new Error('Bạn không có quyền cập nhật khóa học này.');
    }

    // Admin sửa khóa của giáo viên: giữ nguyên chủ khóa, không chuyển sang tên
    // admin — nếu không giáo viên mất quyền quản lý khóa của chính mình.
    if (existingCourse?.teacher_id) {
      payload.teacher_id = existingCourse.teacher_id;
    }
  }

  if (!existingCourseId) {
    const { data: existingCourses, error } = await supabaseAdmin
      .from('courses')
      .select('id, teacher_id')
      .eq('slug', payload.slug)
      .limit(1);
      
    const existingCourse = existingCourses?.[0];

    if (!error && existingCourse?.teacher_id === teacherId) {
      existingCourseId = existingCourse.id;
    } else if (!error && existingCourse) {
      payload.slug = `${payload.slug}-${Date.now().toString(36)}`;
    }
  }

  if (existingCourseId) {
    const { data, error } = await supabaseAdmin
      .from('courses')
      .upsert({ id: existingCourseId, ...payload }, { onConflict: 'id' })
      .select(
        'id, slug, title, description, price, status, teacher_id, banner_url, created_at, updated_at, package_total_sessions, package_duration_months'
      )
      .single();

    if (error) {
      throw error;
    }

    return data;
  }

  const { data, error } = await supabaseAdmin
    .from('courses')
    .insert(payload)
    .select('id, slug, title, description, price, status, teacher_id, banner_url, created_at, updated_at')
    .single();

  if (error) {
    throw error;
  }

  return data;
}

async function syncChapterLessons(chapterId, lessons = []) {
  const safeLessons = Array.isArray(lessons) ? lessons : [];
  const { data: existingLessons, error: existingError } = await supabaseAdmin
    .from('lessons')
    .select('id, position')
    .eq('chapter_id', chapterId)
    .order('position', { ascending: true });

  if (existingError) {
    throw existingError;
  }

  const existingByPosition = new Map((existingLessons || []).map((lesson) => [Number(lesson.position), lesson]));
  // A copied/imported draft can contain the same persisted lesson id twice. Each
  // row in an upsert batch must have a distinct conflict key for Postgres.
  const assignedLessonIds = new Set();
  const touchedLessonIds = new Set();
  const syncedLessons = [];
  const lessonDraftRows = safeLessons.map((lesson, lessonIndex) => {
    const position = lessonIndex + 1;
    const draftLessonId = lesson?.databaseId || lesson?.id;
    const candidateLessonId = isUuid(draftLessonId)
      ? draftLessonId
      : existingByPosition.get(position)?.id;
    const lessonId = candidateLessonId && !assignedLessonIds.has(candidateLessonId)
      ? candidateLessonId
      : randomUUID();
    assignedLessonIds.add(lessonId);

    return {
      lesson,
      position,
      payload: {
        id: lessonId,
        chapter_id: chapterId,
        title: String(lesson?.title || `Bài ${position}`).trim(),
        video_url: lesson?.videoUrl || lesson?.videoEmbedUrl || null,
        content: buildLessonContent(lesson, position),
        position,
        is_preview: Boolean(lesson?.isPreview ?? lesson?.is_preview ?? position === 1)
      }
    };
  });

  const savedLessons = await writeLessonPayloads(lessonDraftRows.map(({ payload }) => payload));
  const savedById = new Map(savedLessons.map((lesson) => [lesson.id, lesson]));

  for (const { lesson, position, payload } of lessonDraftRows) {
    const savedLesson = savedById.get(payload.id);
    if (!savedLesson) {
      throw new Error(`Không thể đồng bộ bài học vị trí ${position}.`);
    }
    touchedLessonIds.add(savedLesson.id);
    syncedLessons.push(normalizeLessonRecord(savedLesson, lesson, position));
  }

  const staleLessonIds = (existingLessons || [])
    .map((lesson) => lesson.id)
    .filter((lessonId) => !touchedLessonIds.has(lessonId));

  if (staleLessonIds.length) {
    const { error } = await supabaseAdmin.from('lessons').delete().in('id', staleLessonIds);
    if (error) {
      throw error;
    }
  }

  return syncedLessons;
}

async function syncCourseSections(courseId, sections = []) {
  const safeSections = Array.isArray(sections) ? sections : [];
  const { data: existingChapters, error: existingError } = await supabaseAdmin
    .from('chapters')
    .select('id, position')
    .eq('course_id', courseId)
    .order('position', { ascending: true });

  if (existingError) {
    throw existingError;
  }

  const existingByPosition = new Map((existingChapters || []).map((chapter) => [Number(chapter.position), chapter]));
  const touchedChapterIds = new Set();
  const syncedSections = [];

  for (const [sectionIndex, section] of safeSections.entries()) {
    const position = sectionIndex + 1;
    const draftChapterId = section?.databaseId || section?.id;
    const existingChapterId = isUuid(draftChapterId)
      ? draftChapterId
      : existingByPosition.get(position)?.id;
    const payload = {
      course_id: courseId,
      title: String(section?.title || `Module ${position}`).trim(),
      position
    };

    const query = existingChapterId
      ? supabaseAdmin.from('chapters').update(payload).eq('id', existingChapterId)
      : supabaseAdmin.from('chapters').insert(payload);

    const { data: savedChapter, error } = await query
      .select('id, course_id, title, position')
      .single();

    if (error) {
      throw error;
    }

    touchedChapterIds.add(savedChapter.id);
    const lessons = await syncChapterLessons(savedChapter.id, section?.lessons || []);
    syncedSections.push({
      ...section,
      id: savedChapter.id,
      databaseId: savedChapter.id,
      title: savedChapter.title,
      position: savedChapter.position,
      lessons
    });
  }

  const staleChapterIds = (existingChapters || [])
    .map((chapter) => chapter.id)
    .filter((chapterId) => !touchedChapterIds.has(chapterId));

  if (staleChapterIds.length) {
    const { error } = await supabaseAdmin.from('chapters').delete().in('id', staleChapterIds);
    if (error) {
      throw error;
    }
  }

  return syncedSections;
}

/**
 * GET /api/courses
 * Returns all published courses. Uses mock data only when Supabase is not configured.
 */
router.get('/', async (_req, res) => {
  if (!isSupabaseAdminReady()) {
    return res.json({ data: mockCourses, mode: 'mock' });
  }

  try {
    const { data, error } = await supabaseAdmin
      .from('courses')
      .select(
        'id, slug, title, description, price, status, banner_url, teacher_id, updated_at, package_total_sessions, package_duration_months'
      )
      .eq('status', 'published')
      .order('updated_at', { ascending: false });

    if (error) {
      console.warn('[GET /api/courses] Supabase error:', error.message);
      return res.status(500).json({ data: [], message: 'Lỗi truy vấn khóa học.', mode: 'supabase-error' });
    }

    // Danh mục khóa công khai — giống nhau với mọi khách, cho CDN giữ bản trả về.
    res.set('Cache-Control', 'public, max-age=0, s-maxage=60, stale-while-revalidate=300');

    return res.json({ data: data || [], mode: 'supabase' });
  } catch (err) {
    console.error('[GET /api/courses]', err.message);
    return res.status(500).json({ data: [], message: 'Lỗi máy chủ.', mode: 'supabase-error' });
  }
});

/**
 * POST /api/courses/publish
 * Publishes a teacher course and syncs its chapters/lessons with Supabase.
 */
router.post('/publish', requireAuth, requireRole('teacher', 'admin'), async (req, res) => {
  const course = req.body?.course;

  if (!course?.title) {
    return res.status(400).json({ message: 'Thiếu tên khóa học.' });
  }

  if (!Array.isArray(course.sections) || course.sections.length === 0) {
    return res.status(400).json({ message: 'Khóa học cần có ít nhất một chương hoặc bài học.' });
  }

  if (!isSupabaseAdminReady()) {
    return res.status(503).json({
      message: 'Server chưa có SUPABASE_SERVICE_ROLE_KEY nên chưa thể đồng bộ bài học lên Supabase.'
    });
  }

  try {
    const savedCourse = await saveCourseRecord(course, req.user);
    const sections = await syncCourseSections(savedCourse.id, course.sections);

    return res.json({
      data: {
        ...savedCourse,
        sections
      },
      mode: 'supabase'
    });
  } catch (err) {
    console.error('[POST /api/courses/publish]', err.message);
    return res.status(500).json({
      message: err.message || 'Chưa thể đăng khóa học lên Supabase.'
    });
  }
});

/**
 * PATCH /api/courses/lessons/:lessonId/questions
 * Updates the practice questions that belong directly to a lesson video.
 */
router.patch('/lessons/:lessonId/questions', requireAuth, requireRole('teacher', 'admin'), async (req, res) => {
  const { lessonId } = req.params;

  if (!isUuid(lessonId)) {
    return res.status(400).json({ message: 'Lesson không hợp lệ để lưu câu hỏi video.' });
  }

  if (!Array.isArray(req.body?.questions)) {
    return res.status(400).json({ message: 'Danh sách câu hỏi phải là một mảng.' });
  }

  if (!isSupabaseAdminReady()) {
    return res.status(503).json({
      message: 'Server chưa có SUPABASE_SERVICE_ROLE_KEY nên chưa thể lưu câu hỏi video lên Supabase.'
    });
  }

  try {
    const { data: lesson, error: lessonError } = await supabaseAdmin
      .from('lessons')
      .select('id, chapter_id, title, video_url, content, position, is_preview')
      .eq('id', lessonId)
      .maybeSingle();

    if (lessonError) {
      throw lessonError;
    }

    if (!lesson) {
      return res.status(404).json({ message: 'Không tìm thấy bài học để lưu câu hỏi.' });
    }

    const { data: chapter, error: chapterError } = await supabaseAdmin
      .from('chapters')
      .select('id, course_id')
      .eq('id', lesson.chapter_id)
      .maybeSingle();

    if (chapterError) {
      throw chapterError;
    }

    if (!chapter) {
      return res.status(404).json({ message: 'Không tìm thấy chương của bài học.' });
    }

    const { data: course, error: courseError } = await supabaseAdmin
      .from('courses')
      .select('id, teacher_id')
      .eq('id', chapter.course_id)
      .maybeSingle();

    if (courseError) {
      throw courseError;
    }

    if (!course) {
      return res.status(404).json({ message: 'Không tìm thấy khóa học của bài học.' });
    }

    if (req.user.role !== 'admin' && course.teacher_id !== req.user.id) {
      return res.status(403).json({ message: 'Bạn không có quyền sửa câu hỏi của bài học này.' });
    }

    const metadata = parseLessonContent(lesson.content);
    // Có `tabs` → chủ đề dùng model tab; `exercises` phẳng vẫn được ghi kèm (gộp
    // từ mọi tab bài tập) để questionCount và các bản đọc cũ không phải đổi theo.
    const tabs = normalizeLessonTabs(req.body.tabs);
    const questions = tabs.length
      ? flattenLessonTabExercises(tabs)
      : req.body.questions.map(normalizeLessonQuestion).filter((question) => question.prompt);

    const videoTab = tabs.find((tab) => tab.kind === 'video');
    const nextVideoUrl =
      typeof req.body.videoUrl === 'string' && req.body.videoUrl.trim()
        ? req.body.videoUrl.trim()
        : videoTab?.videoUrl || metadata.videoUrl || lesson.video_url || '';

    const nextContent = {
      ...metadata,
      version: LESSON_CONTENT_VERSION,
      questionCount: questions.length,
      exerciseType: metadata.exerciseType || 'Bài luyện video',
      ...(tabs.length ? { tabs, videoUrl: nextVideoUrl } : {}),
      exercises: questions
    };

    const updatePayload = tabs.length
      ? { content: nextContent, video_url: nextVideoUrl }
      : { content: nextContent };

    let updateResult = await supabaseAdmin
      .from('lessons')
      .update(updatePayload)
      .eq('id', lessonId)
      .select('id, title, content')
      .single();

    if (updateResult.error && shouldRetrySerializedContent(updateResult.error)) {
      updateResult = await supabaseAdmin
        .from('lessons')
        .update({ ...updatePayload, content: JSON.stringify(nextContent) })
        .eq('id', lessonId)
        .select('id, title, content')
        .single();
    }

    if (updateResult.error) {
      throw updateResult.error;
    }

    return res.json({
      data: {
        lessonId: updateResult.data.id,
        questions,
        questionCount: questions.length,
        tabs
      },
      mode: 'supabase'
    });
  } catch (err) {
    console.error('[PATCH /api/courses/lessons/:lessonId/questions]', err.message);
    return res.status(500).json({
      message: err.message || 'Chưa thể lưu câu hỏi video lên Supabase.'
    });
  }
});

/**
 * GET /api/courses/mine
 * Returns the current teacher's own courses (any status — draft or
 * published) with sections/lessons, so the "my courses" list on the teacher
 * dashboard reflects Supabase instead of only the per-browser localStorage
 * cache written at publish time. Must be registered before GET /:courseId
 * or "mine" would be swallowed as a courseId param.
 */
router.get('/mine', requireAuth, requireRole('teacher', 'admin'), async (req, res) => {
  if (!isSupabaseAdminReady()) {
    return res.json({ data: [], mode: 'mock' });
  }

  // ?view=summary bỏ cột content (ngân hàng câu hỏi) của bài: cả danh sách
  // khóa của một giảng viên nặng ~5.7MB chủ yếu vì cột này, trong khi trang
  // chỉ cần tên/ID khóa (vd. Flashcard) không dùng tới.
  const summaryOnly = String(req.query.view || '') === 'summary';
  const lessonColumns = summaryOnly
    ? 'id, chapter_id, title, video_url, position, is_preview'
    : 'id, chapter_id, title, video_url, content, position, is_preview';

  try {
    // Một truy vấn lồng thay cho ba lượt nối đuôi; trước đây lượt lấy bài đưa
    // cả trăm UUID chương vào URL (.in('chapter_id', ...)).
    const { data: courses, error: coursesError } = await supabaseAdmin
      .from('courses')
      .select(
        'id, slug, title, description, price, status, banner_url, teacher_id, updated_at, package_total_sessions, package_duration_months,' +
          `chapters(id, title, position, lessons(${lessonColumns}))`
      )
      .eq('teacher_id', req.user.id)
      .order('updated_at', { ascending: false });

    if (coursesError) throw coursesError;

    const byPosition = (a, b) => (a.position ?? 0) - (b.position ?? 0);
    const data = (courses || []).map(({ chapters, ...course }) => ({
      ...course,
      sections: [...(chapters || [])].sort(byPosition).map((chapter) => ({
        title: chapter.title,
        lessons: [...(chapter.lessons || [])].sort(byPosition)
      }))
    }));

    return res.json({ data, mode: 'supabase' });
  } catch (err) {
    console.error('[GET /api/courses/mine]', err.message);
    return res.status(500).json({ message: 'Không thể tải danh sách khóa học của bạn.' });
  }
});

/**
 * GET /api/courses/lesson-counts
 * Số bài thật của từng khóa đang bán ({ [courseId]: số bài }), để thẻ combo tự
 * cộng. Client không tự đếm được: RLS chỉ cho khách thấy bài xem thử.
 * Phải đăng ký trước GET /:courseId.
 */
router.get('/lesson-counts', async (_req, res) => {
  if (!isSupabaseAdminReady()) {
    return res.json({ data: {}, mode: 'mock' });
  }

  try {
    const { data: courses, error } = await supabaseAdmin
      .from('courses')
      .select('id, chapters(lessons(count))')
      .eq('status', 'published');

    if (error) throw error;

    const data = Object.fromEntries(
      (courses || []).map((course) => [
        course.id,
        (course.chapters || []).reduce((total, chapter) => total + (chapter.lessons?.[0]?.count || 0), 0)
      ])
    );

    res.set('Cache-Control', 'public, max-age=0, s-maxage=60, stale-while-revalidate=300');
    return res.json({ data, mode: 'supabase' });
  } catch (err) {
    console.error('[GET /api/courses/lesson-counts]', err.message);
    return res.status(500).json({ message: 'Không thể đếm số bài học.' });
  }
});

/**
 * GET /api/courses/:courseId
 * Returns a single course with its chapters and lessons.
 */
router.get('/:courseId', async (req, res) => {
  const { courseId } = req.params;
  // Trang chi tiết khóa chỉ vẽ tên chương và tên bài, nhưng ngân hàng câu hỏi
  // nằm chung trong lessons.content nên nó phải tải cả bộ đề của toàn khóa —
  // với HSK 1 là 472KB/530KB payload chỉ để hiện 214 dòng tiêu đề. `?view=summary`
  // cắt phần câu hỏi ngay tại server và chỉ trả lại số câu.
  const summaryOnly = String(req.query.view || '') === 'summary';

  if (!isSupabaseAdminReady()) {
    const course = mockCourses.find((c) => c.id === courseId || c.slug === courseId);
    if (!course) return res.status(404).json({ message: 'Không tìm thấy khóa học.' });
    return res.json({ data: course, mode: 'mock' });
  }

  try {
    // Một truy vấn lồng thay cho ba lượt đi-về courses → chapters → lessons.
    let courseQuery = supabaseAdmin
      .from('courses')
      .select(
        // '*' cho cột của khóa để có tutoring_price (giá dạy kèm) mà không vỡ
        // khi migration dạy kèm chưa chạy.
        '*, chapters(id, title, position, lessons(id, chapter_id, title, video_url, content, position, is_preview))'
      );

    courseQuery = isUuid(courseId)
      ? courseQuery.or(`id.eq.${courseId},slug.eq.${courseId}`)
      : courseQuery.eq('slug', courseId);

    const { data: course, error } = await courseQuery.maybeSingle();

    if (error || !course) {
      return res.status(404).json({ message: 'Không tìm thấy khóa học.' });
    }

    // Chỉ người có quyền mới nhận link video và bài tập của bài không cho xem
    // thử. Trước đây API trả hết cho cả khách, ổ khóa chỉ nằm ở giao diện.
    const viewer = await readOptionalUser(req);
    const access = await loadLessonAccess(course, viewer);
    const canOpen = (lesson) =>
      access.full || lesson.is_preview || access.assignedTitles.has(lesson.title);

    const { chapters, ...courseFields } = course;
    // id/position của chương đi kèm ra client: trình sửa ngay trong phòng học
    // cần biết chương đích là chương nào khi kéo một bài sang chương khác.
    const sections = sortByPosition(chapters).map((chapter) => ({
      id: chapter.id,
      title: chapter.title,
      position: chapter.position,
      lessons: sortByPosition(chapter.lessons).map((lesson) => {
        if (!canOpen(lesson)) return lockLesson(lesson);
        return summaryOnly ? stripLessonQuestions(lesson) : lesson;
      })
    }));

    if (req.headers.authorization) {
      // Bản trả về phụ thuộc người xem: không cho CDN giữ.
      res.set('Cache-Control', 'private, no-store');
      res.set('Vary', 'Authorization');
    } else {
      // Bản cho khách giống nhau với mọi người (bài khóa đã bị che) nên vẫn
      // cho CDN của Vercel giữ như trước.
      res.set('Cache-Control', 'public, max-age=0, s-maxage=60, stale-while-revalidate=300');
      res.set('Vary', 'Authorization');
    }

    return res.json({ data: { ...courseFields, sections }, mode: 'supabase' });
  } catch (err) {
    console.error('[GET /api/courses/:courseId]', err.message);
    return res.status(500).json({ message: 'Lỗi máy chủ.' });
  }
});

/**
 * PATCH /api/courses/lessons/reorder
 * Đổi vị trí bài học ngay từ phòng học. Nhận danh sách { lessonId, chapterId,
 * position } và chỉ ghi đúng những bài có thay đổi.
 *
 * Chặn quyền ba lớp: middleware (đăng nhập + vai trò), checkReorderAccess
 * (đối chiếu chủ khóa cho cả chương nguồn lẫn chương đích), và RLS của
 * Supabase là lớp cuối. Vai trò lấy từ bảng profiles trong requireAuth chứ
 * không tin client gửi lên.
 */
router.patch('/lessons/reorder', requireAuth, requireRole('teacher', 'admin'), async (req, res) => {
  const { moves, error: parseError } = parseReorderMoves(req.body);

  if (parseError) {
    return res.status(400).json({ message: parseError });
  }

  if (!isSupabaseAdminReady()) {
    return res.status(503).json({
      message: 'Server chưa có SUPABASE_SERVICE_ROLE_KEY nên chưa thể đổi vị trí bài học.'
    });
  }

  try {
    const { lessonIds, chapterIds } = collectReorderIds(moves);

    const { data: lessons, error: lessonError } = await supabaseAdmin
      .from('lessons')
      .select('id, chapter_id, position')
      .in('id', lessonIds);

    if (lessonError) {
      throw lessonError;
    }

    // Nạp cả chương đích lẫn chương nguồn: thiếu chương nguồn thì không phát
    // hiện được cú kéo vượt sang khóa khác.
    const involvedChapterIds = [
      ...new Set([...chapterIds, ...(lessons || []).map((lesson) => lesson.chapter_id)])
    ];

    const { data: chapters, error: chapterError } = await supabaseAdmin
      .from('chapters')
      .select('id, course_id')
      .in('id', involvedChapterIds);

    if (chapterError) {
      throw chapterError;
    }

    const courseIds = [...new Set((chapters || []).map((chapter) => chapter.course_id))];
    const { data: courses, error: courseError } = await supabaseAdmin
      .from('courses')
      .select('id, teacher_id')
      .in('id', courseIds);

    if (courseError) {
      throw courseError;
    }

    const access = checkReorderAccess({
      role: req.user.role,
      userId: req.user.id,
      moves,
      lessons: lessons || [],
      chapters: chapters || [],
      courses: courses || []
    });

    if (!access.ok) {
      return res.status(access.status).json({ message: access.message });
    }

    const lessonById = new Map((lessons || []).map((lesson) => [lesson.id, lesson]));
    // Chỉ ghi bài thật sự đổi chương hoặc đổi vị trí.
    const changed = moves.filter((move) => {
      const lesson = lessonById.get(move.lessonId);
      return lesson.chapter_id !== move.chapterId || Number(lesson.position) !== move.position;
    });

    for (const move of changed) {
      const { error: updateError } = await supabaseAdmin
        .from('lessons')
        .update({ chapter_id: move.chapterId, position: move.position })
        .eq('id', move.lessonId);

      if (updateError) {
        throw updateError;
      }
    }

    return res.json({ data: { updated: changed.length, moves }, mode: 'supabase' });
  } catch (err) {
    console.error('[PATCH /api/courses/lessons/reorder]', err.message);
    return res.status(500).json({ message: 'Chưa thể đổi vị trí bài học.' });
  }
});

/**
 * PATCH /api/courses/chapters/reorder
 * Đổi thứ tự chương ngay từ phòng học. Nhận danh sách { chapterId, position }.
 *
 * Chặn quyền ba lớp giống route đổi vị trí bài: middleware (đăng nhập + vai
 * trò), checkChapterReorderAccess (mọi chương phải cùng một khóa và khóa đó
 * phải do người dùng phụ trách), rồi RLS của Supabase là lớp cuối.
 */
router.patch('/chapters/reorder', requireAuth, requireRole('teacher', 'admin'), async (req, res) => {
  const { moves, error: parseError } = parseChapterMoves(req.body);

  if (parseError) {
    return res.status(400).json({ message: parseError });
  }

  if (!isSupabaseAdminReady()) {
    return res.status(503).json({
      message: 'Server chưa có SUPABASE_SERVICE_ROLE_KEY nên chưa thể đổi thứ tự chương.'
    });
  }

  try {
    const chapterIds = collectChapterIds(moves);

    const { data: chapters, error: chapterError } = await supabaseAdmin
      .from('chapters')
      .select('id, course_id, position')
      .in('id', chapterIds);

    if (chapterError) {
      throw chapterError;
    }

    const courseIds = [...new Set((chapters || []).map((chapter) => chapter.course_id))];
    const { data: courses, error: courseError } = await supabaseAdmin
      .from('courses')
      .select('id, teacher_id')
      .in('id', courseIds);

    if (courseError) {
      throw courseError;
    }

    const access = checkChapterReorderAccess({
      role: req.user.role,
      userId: req.user.id,
      moves,
      chapters: chapters || [],
      courses: courses || []
    });

    if (!access.ok) {
      return res.status(access.status).json({ message: access.message });
    }

    const chapterById = new Map((chapters || []).map((chapter) => [chapter.id, chapter]));
    const changed = moves.filter((move) => Number(chapterById.get(move.chapterId).position) !== move.position);

    for (const move of changed) {
      const { error: updateError } = await supabaseAdmin
        .from('chapters')
        .update({ position: move.position })
        .eq('id', move.chapterId);

      if (updateError) {
        throw updateError;
      }
    }

    return res.json({ data: { updated: changed.length, courseId: access.courseId }, mode: 'supabase' });
  } catch (err) {
    console.error('[PATCH /api/courses/chapters/reorder]', err.message);
    return res.status(500).json({ message: 'Chưa thể đổi thứ tự chương.' });
  }
});

export default router;
