// Luật cúp, chuỗi ngày học và chứng chỉ (chương trình hoàn 100% học phí).
//
// - Cúp video: xem đủ 90% thời lượng (tính theo thời gian xem thật, tua không
//   được cộng). Cúp bài tập: đúng từ 90%. Cúp tuyệt đối: đúng 100%.
// - Mỗi ngày đạt từ 2 cúp trong khóa thì nối chuỗi; nghỉ 1 ngày là mất chuỗi,
//   mỗi tháng có 3 lượt khôi phục.
// - Ngày tính theo giờ Việt Nam. Học lại bài cũ vẫn được tính cúp cho ngày đó,
//   nên người học nhanh hết bài vẫn giữ được chuỗi bằng cách ôn tập.
//
// Phần chấm điểm phải khớp client/src/lib/lessonQuestions.js.

export const WATCH_RATIO = 0.9;
export const EXERCISE_RATIO = 0.9;
export const CUPS_PER_DAY = 2;
export const RECOVERIES_PER_MONTH = 3;
// Không đọc được thời lượng video thì đòi xem 10 phút.
export const FALLBACK_VIDEO_SECONDS = 600;
// Client báo 20 giây/lần. Im lặng lâu hơn mức này là đã ngừng xem, không cộng bù.
export const MAX_PING_GAP_SECONDS = 45;

const DAY_MS = 86400000;
const VN_OFFSET_MS = 7 * 3600000;
const OPTION_LABELS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Ngày theo giờ Việt Nam, dạng YYYY-MM-DD. */
export function vnDay(date = new Date()) {
  return new Date(new Date(date).getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
}

export function addDays(day, amount) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + amount * DAY_MS).toISOString().slice(0, 10);
}

// ── Nội dung bài học ──────────────────────────────────────────────────────

export function parseContent(content) {
  let value = content;
  for (let depth = 0; depth < 2 && typeof value === 'string'; depth += 1) {
    try {
      value = JSON.parse(value);
    } catch {
      return {};
    }
  }
  return value && typeof value === 'object' ? value : {};
}

const text = (value) => String(value ?? '').trim();
const listOf = (value) => (Array.isArray(value) ? value : []);
const freeText = (value) =>
  String(value ?? '')
    .toLowerCase()
    .replace(/[.,!?;:"'“”‘’]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Rút câu hỏi về đúng phần cần để chấm: { id, kind, max, answer }. */
function toGradable(question, index) {
  const id = text(question?.id || `lesson-question-${index + 1}`);
  const type = question?.type || 'multiple_choice';
  const correct = text(question?.correctAnswer ?? question?.answer);

  if (type === 'writing' || type === 'reading') return { id, kind: type, max: 0 };

  if (type === 'matching') {
    const rights = listOf(question?.pairs)
      .map((pair) => [text(pair?.left ?? pair?.term), text(pair?.right ?? pair?.answer)])
      .filter(([left, right]) => left && right)
      .map(([, right]) => right);
    return { id, kind: type, max: rights.length, answer: rights };
  }

  if (type === 'fill_blank' || type === 'listening') {
    const accepted = listOf(question?.acceptedAnswers).map(text).filter(Boolean);
    const answers = accepted.length ? accepted : correct ? [correct] : [];
    return { id, kind: 'text', max: answers.length ? 1 : 0, answer: answers.map(freeText) };
  }

  if (type === 'true_false') {
    return { id, kind: type, max: ['true', 'false'].includes(correct) ? 1 : 0, answer: correct };
  }

  const options = listOf(question?.options)
    .map((option, optionIndex) =>
      option && typeof option === 'object'
        ? {
            label: text(option.label || OPTION_LABELS[optionIndex] || optionIndex + 1).toUpperCase(),
            text: text(option.text || option.value || option.label)
          }
        : { label: OPTION_LABELS[optionIndex] || String(optionIndex + 1), text: text(option) }
    )
    .filter((option) => option.text);
  const match =
    correct &&
    (options.find((option) => option.label === correct.toUpperCase()) ||
      options.find((option) => option.text.toLowerCase() === correct.toLowerCase()));
  return { id, kind: 'choice', max: match ? 1 : 0, answer: match ? match.label : '' };
}

function scoreQuestion(question, answer) {
  if (!question.max) return 0;
  if (question.kind === 'matching') {
    return question.answer.filter((right, index) => String(answer?.[index] ?? '') === right).length;
  }
  if (question.kind === 'text') {
    const given = freeText(answer);
    return given && question.answer.includes(given) ? 1 : 0;
  }
  if (question.kind === 'true_false') return String(answer ?? '') === question.answer ? 1 : 0;
  return String(answer ?? '').toUpperCase() === question.answer ? 1 : 0;
}

/** Các tab bài tập chấm được của một bài: [{ id, max, questions }]. */
export function getGradableTabs(rawContent) {
  const content = parseContent(rawContent);
  const tabs = listOf(content.tabs);
  const source = tabs.length
    ? tabs.map((tab, index) => ({
        id: text(tab?.id) || `lesson-tab-${index + 1}`,
        kind: tab?.kind,
        exercises: Array.isArray(tab?.exercises) ? tab.exercises : listOf(tab?.questions)
      }))
    : [
        {
          id: 'lesson-tab-exercise-1',
          exercises: Array.isArray(content.exercises) ? content.exercises : listOf(content.questions)
        }
      ];

  return source
    .filter((tab) => tab.kind !== 'video')
    .map((tab) => {
      const questions = tab.exercises.map(toGradable);
      return { id: tab.id, questions, max: questions.reduce((sum, question) => sum + question.max, 0) };
    })
    .filter((tab) => tab.max > 0);
}

export function gradeTab(tab, answers = {}) {
  return tab.questions.reduce((sum, question) => sum + scoreQuestion(question, answers?.[question.id]), 0);
}

export function getLessonVideoUrl(lesson) {
  const content = parseContent(lesson?.content);
  const tab = listOf(content.tabs).find((item) => item?.kind === 'video');
  return text(tab?.videoUrl || lesson?.video_url || content.videoUrl || content.videoEmbedUrl);
}

/** Cúp bài tập đạt được khi TẤT CẢ tab đã nộp; tab chưa làm tính 0 điểm. */
export function getExerciseCups(tabs, scores = {}) {
  const max = tabs.reduce((sum, tab) => sum + tab.max, 0);
  if (!max) return [];
  const score = tabs.reduce((sum, tab) => sum + Math.min(Number(scores?.[tab.id]) || 0, tab.max), 0);
  if (score >= max) return ['exercise', 'perfect'];
  return score / max >= EXERCISE_RATIO ? ['exercise'] : [];
}

// ── Thời gian xem ─────────────────────────────────────────────────────────

/** Số giây được cộng cho một lần báo: thời gian thật từ lần báo trước của học viên. */
export function getWatchCredit(lastPingAt, now = new Date()) {
  if (!lastPingAt) return 0;
  // Làm tròn chứ không cắt bỏ phần lẻ: cắt thì mỗi lần báo hụt tới 1 giây, giờ
  // xem tụt dần so với đồng hồ của video.
  const gap = Math.round((new Date(now).getTime() - new Date(lastPingAt).getTime()) / 1000);
  return gap > 0 && gap <= MAX_PING_GAP_SECONDS ? gap : 0;
}

export function getRequiredWatchSeconds(durationSeconds) {
  return Math.ceil((durationSeconds > 0 ? durationSeconds : FALLBACK_VIDEO_SECONDS) * WATCH_RATIO);
}

// ── Chuỗi ngày học ────────────────────────────────────────────────────────

/**
 * @param {string[]} cupDays ngày của từng cúp (mỗi cúp một phần tử)
 * @param {Array<{missed_on: string, created_at: string}>} recoveries
 */
export function computeStreak(cupDays = [], recoveries = [], now = new Date()) {
  const today = vnDay(now);
  const counts = new Map();
  cupDays.forEach((day) => counts.set(day, (counts.get(day) || 0) + 1));
  const isActive = (day) => (counts.get(day) || 0) >= CUPS_PER_DAY;
  const recovered = new Set(recoveries.map((row) => row.missed_on));
  const usedThisMonth = recoveries.filter((row) => vnDay(row.created_at).slice(0, 7) === today.slice(0, 7)).length;
  const recoveriesLeft = Math.max(0, RECOVERIES_PER_MONTH - usedThisMonth);

  const firstDay = [...counts.keys()].filter(isActive).sort()[0];
  let current = 0;
  let best = 0;
  // Khoảng nghỉ gần nhất: lấp được thì chuỗi trước đó nối lại với hôm nay.
  let gap = [];
  let inGap = false;

  for (let day = firstDay; day && day <= today; day = addDays(day, 1)) {
    if (isActive(day)) {
      current += 1;
      best = Math.max(best, current);
      inGap = false;
    } else if (recovered.has(day)) {
      // Ngày khôi phục giữ chuỗi chứ không cộng thêm ngày.
      inGap = false;
    } else if (day !== today) {
      gap = inGap ? [...gap, day] : [day];
      inGap = true;
      current = 0;
    }
  }

  return {
    current,
    best,
    todayCups: counts.get(today) || 0,
    recoveriesLeft,
    missedDays: gap.length,
    recoverableDays: gap.length && gap.length <= recoveriesLeft ? gap : []
  };
}

// ── Hoàn thành khóa ───────────────────────────────────────────────────────

/**
 * Chuỗi cần đạt để nhận chứng chỉ: mỗi bài một ngày, nhưng không vượt quá số
 * ngày của gói học.
 */
export function getRequiredStreak(lessonCount, packageMonths) {
  const packageDays = Number(packageMonths) > 0 ? Number(packageMonths) * 30 : Infinity;
  return Math.max(1, Math.min(lessonCount, packageDays));
}

/** lessons: [{ id, hasVideo, hasExercise }]; earned: Map lessonId → Set(kind). */
export function getCourseCompletion(lessons, earned) {
  let done = 0;
  let total = 0;
  lessons.forEach((lesson) => {
    const kinds = earned.get(lesson.id) || new Set();
    if (lesson.hasVideo) {
      total += 1;
      done += kinds.has('video') ? 1 : 0;
    }
    if (lesson.hasExercise) {
      total += 1;
      done += kinds.has('exercise') ? 1 : 0;
    }
  });
  return { done, total, complete: total > 0 && done === total };
}
