import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../providers/AuthProvider';
import { canManageCourse, getDashboardPathForRole, getEffectiveRole } from '../lib/permissions';
import {
  createAssignment,
  getAssignmentAttemptsForStudent,
  getAssignmentsForStudent,
  getAssignmentsForTeacher,
  getCourseOptions,
  MOCK_ASSIGNMENTS_STORAGE_KEY,
  saveAssignmentAttempt
} from '../lib/assignmentService';
import {
  getCourseBySlug,
  getCourseCatalog,
  getOwnedCourseIds,
  readAllTeacherManagedCourses,
  reconcileManagedCourses,
  PURCHASED_COURSES_STORAGE_KEY,
  reorderCourseChapters,
  reorderCourseLessons,
  saveLessonTabsToSupabase
} from '../lib/courseService';
import { getLessonProgress, saveLessonProgress } from '../lib/progressService';
import { LessonFlashcardPanel, useLessonFlashcardSet } from './learning/LessonFlashcards';
import {
  DEFAULT_READING_PROMPT,
  formatLessonCorrectAnswer,
  formatReadingWordsText,
  getCorrectOptionLabel,
  getLessonQuestionTypeLabel,
  isLessonQuestionAnswered,
  LESSON_QUESTION_TYPES,
  normalizeLessonQuestion,
  parseReadingWordsText,
  scoreLessonQuestion,
  scoreLessonQuestions
} from '../lib/lessonQuestions';
import {
  buildLessonTabs,
  countLessonTabQuestions,
  createExerciseTab,
  flattenLessonTabExercises,
  getExerciseTabs,
  getVideoTab,
  serializeLessonTabs
} from '../lib/lessonTabs';
import { CHINESE_STROKES, getStrokeById } from '../lib/strokes';
import { getLessonPath, isLessonComplete } from '../lib/lessonStars';
import { getCourseRewards, submitExerciseForCups } from '../lib/rewardsService';
import { LessonRewards, WatchProgress } from '../components/LessonRewards';
import { CourseLessonList } from '../components/CourseLessonList';
import { ListeningAudio } from '../components/ListeningAudio';
import { RichText } from '../components/RichText';
import { ReadingWordCards, speakChinese } from '../components/ReadingWordCards';
import { StrokeGlyph } from '../components/StrokeGlyph';
import { StrokePractice } from './learning/StrokePractice';
import { uploadLessonAudio, uploadLessonImage } from '../lib/storageService';
import { AudioUploadField } from '../components/AudioUploadField';
import { ImageUploadField } from '../components/ImageUploadField';
import { logActivity } from '../lib/activityService';
import { usePageTitle } from '../hooks/usePageTitle';
import { useUnsavedChangesWarning } from '../hooks/useUnsavedChangesWarning';
import { PaginationControls, usePagination } from '../components/Pagination';
import { scrollIntoViewRespectingMotion } from '../lib/scrollMotion';
// Thư viện đọc Excel nặng 142KB gzip và chỉ giảng viên mới dùng tới (nút "Nhập
// Excel" khi soạn câu hỏi). Nạp lúc bấm nút, không gói kèm phần học.
import { getEmbeddableVideoUrl, getGoogleDriveViewUrl, getVideoAccessHint, getVideoEmbedIssue, getVideoSourceLabel, isGoogleDriveUrl } from '../lib/videoLinks';
import { courseDetail as mockCourseDetail } from '../data/mock';
import { toFriendlyError } from '../lib/friendlyError';
import { confirmDialog } from '../lib/confirmDialog';

const fallbackLessons = [
  { id: 'lesson-1', title: 'Bài 1. Giới thiệu bản thân', status: 'done', note: 'Khởi động và mẫu câu chào hỏi cơ bản' },
  { id: 'lesson-2', title: 'Bài 2. Phát âm trọng tâm', status: 'active', note: 'Bài học chính kèm luyện nghe và nhại âm' },
  { id: 'lesson-3', title: 'Bài 3. Hội thoại ngắn', status: 'locked', note: 'Mở khóa sau khi được cấp quyền học' },
  { id: 'lesson-4', title: 'Bài 4. Kiểm tra nhanh', status: 'locked', note: 'Bài đánh giá cuối chương' }
];

const defaultOcrText = `Hello = Xin chào
Teacher = Giảng viên
Practice = Luyện tập
Good morning = Chào buổi sáng`;

const ocrFallbackPairs = [
  { term: 'Hello', answer: 'Xin chào' },
  { term: 'Teacher', answer: 'Giảng viên' },
  { term: 'Practice', answer: 'Luyện tập' },
  { term: 'Good morning', answer: 'Chào buổi sáng' }
];

const ocrStatusLabels = {
  idle: 'Chờ tài liệu',
  processing: 'Đang đọc nội dung tài liệu',
  ready: 'Đã sinh bài tập',
  error: 'Cần kiểm tra lại'
};

const storageKeys = {
  audioByLesson: 'learning-audio-by-lesson',
  filesByLesson: 'learning-files-by-lesson',
  purchasedCourses: PURCHASED_COURSES_STORAGE_KEY
};

const learningRoomCachePrefix = 'learning-room-cache-v1';

function getLearningRoomCacheKey(courseKey = 'default', scope = 'global') {
  return `${learningRoomCachePrefix}:${String(scope || 'global').toLowerCase()}:${String(courseKey || 'default').toLowerCase()}`;
}

function readStoredJson(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    if (!value) return fallback;
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function writeStoredJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage failures
  }
}

function removeStoredValue(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore storage failures
  }
}

// Bài làm dở của một tab bài tập trong chủ đề (xem LessonExercisePreview).
function getExerciseProgressKey(lessonId, tabId) {
  return lessonId ? `ngoaingu3k-lesson-answers:${lessonId}:${tabId || 'video'}` : '';
}

function readLearningRoomCache(courseKey, scope = 'global') {
  try {
    const rawValue = localStorage.getItem(getLearningRoomCacheKey(courseKey, scope));
    if (!rawValue) return null;
    const parsedValue = JSON.parse(rawValue);
    return parsedValue && typeof parsedValue === 'object' ? parsedValue : null;
  } catch {
    return null;
  }
}

// Bộ đệm chỉ để mở phòng học nhanh hơn; khóa lớn (HSK 1 từng ~3,4MB/bản) mà
// lưu thì vài khóa đã lấp đầy localStorage và chặn luôn việc lưu phiên đăng
// nhập. Quá ngưỡng thì bỏ lưu đệm, phòng học vẫn tải từ server như thường.
const LEARNING_ROOM_CACHE_MAX_CHARS = 1_000_000;
// Khóa đã biết là quá cỡ thì khỏi JSON.stringify lại cả khóa (vài MB) mỗi lần
// học viên bấm sang bài khác — việc đó làm khựng giao diện rồi cũng bị bỏ đi.
const oversizedLearningRoomCacheKeys = new Set();

function writeLearningRoomCache(courseKey, scope = 'global', snapshot) {
  const key = getLearningRoomCacheKey(courseKey, scope);
  if (oversizedLearningRoomCacheKeys.has(key)) {
    return;
  }
  try {
    const value = JSON.stringify({
      ...snapshot,
      savedAt: new Date().toISOString()
    });
    if (value.length > LEARNING_ROOM_CACHE_MAX_CHARS) {
      oversizedLearningRoomCacheKeys.add(key);
      localStorage.removeItem(key);
      return;
    }
    localStorage.setItem(key, value);
  } catch {
    // ignore storage failures
  }
}

function getCourseRouteKey(course) {
  return course?.id || course?.slug || course?.databaseId || '';
}

function getCourseAccessKeys(course) {
  return [course?.id, course?.slug, course?.databaseId]
    .filter(Boolean)
    .map((value) => String(value).toLowerCase());
}

function cloneFallbackLessons() {
  return (mockCourseDetail.sections || []).map((section) => ({
    ...section,
    lessons: Array.isArray(section.lessons)
      ? section.lessons.map((lesson) => ({ ...lesson }))
      : []
  }));
}

function createTeacherFallbackCourse(courseOptions = [], routeCourseKey = '') {
  const normalizedRouteKey = String(routeCourseKey || '').trim().toLowerCase();
  const matchedOption = courseOptions.find(
    (course) => String(course.key || '').trim().toLowerCase() === normalizedRouteKey
  );
  const fallbackOption = matchedOption || courseOptions[0] || null;

  return {
    ...mockCourseDetail,
    id: fallbackOption?.key || routeCourseKey || mockCourseDetail.id,
    databaseId: fallbackOption?.key || routeCourseKey || mockCourseDetail.id,
    slug: fallbackOption?.key || routeCourseKey || mockCourseDetail.slug,
    title: fallbackOption?.title || mockCourseDetail.title,
    hero: fallbackOption?.title
      ? `${fallbackOption.title} đang ở chế độ mẫu để giáo viên/quản trị vẫn có thể thao tác.`
      : mockCourseDetail.hero,
    summary: fallbackOption?.title || mockCourseDetail.hero,
    sections: cloneFallbackLessons()
  };
}

function createTeacherWorkspaceFallback(course, routeCourseKey = '') {
  const baseCourse = course || createTeacherFallbackCourse([], routeCourseKey);
  return {
    ...baseCourse,
    id: baseCourse.id || routeCourseKey || mockCourseDetail.id,
    databaseId: baseCourse.databaseId || baseCourse.id || routeCourseKey || mockCourseDetail.id,
    slug: baseCourse.slug || routeCourseKey || mockCourseDetail.slug,
    sections: cloneFallbackLessons()
  };
}

function formatAssignmentScope(scope) {
  return scope === 'course_buyers' ? 'Học viên đã mua khóa' : 'Học viên được chọn';
}

function getInitialTeacherDraft() {
  const firstCourse = getCourseOptions()[0] || { key: 'english-foundation', title: 'Tiếng Anh nền tảng A1-A2' };

  return {
    courseKey: firstCourse.key,
    courseTitle: firstCourse.title,
    title: 'Bài tập từ tài liệu',
    description: 'Học viên hoàn thành các câu hỏi được tạo từ PDF, ảnh hoặc tài liệu Drive của giáo viên.',
    assignmentScope: 'course_buyers',
    recipientsText: '',
    attachmentName: '',
    attachmentUrl: ''
  };
}

function normalizeSourceText(text) {
  return String(text || '')
    .replace(/[^\S\r\n]+/g, ' ')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');
}

function extractPdfText(rawText) {
  const plainText = String(rawText || '')
    .replace(/\\([()\\])/g, '$1')
    .replace(/[^\x20-\x7EÀ-ỹ\r\n]+/g, ' ');
  const directText = [...plainText.matchAll(/\(([^()]{3,140})\)\s*Tj/g)].map((match) => match[1]);
  const groupedText = [...plainText.matchAll(/\[((?:.|\n){3,600}?)\]\s*TJ/g)]
    .flatMap((match) => [...match[1].matchAll(/\(([^()]{2,140})\)/g)].map((textMatch) => textMatch[1]));
  const extracted = normalizeSourceText([...directText, ...groupedText].join('\n'));

  return extracted.length > 24 ? extracted : '';
}

function extractLearningPairs(text) {
  const rows = normalizeSourceText(text).split('\n');
  const pairs = rows
    .map((line) => line.match(/^(.{2,42}?)(?:\s*[=:–-]\s*|\s{2,})(.{2,70})$/))
    .filter(Boolean)
    .map((match) => ({
      term: match[1].replace(/^\d+[.)]\s*/, '').trim(),
      answer: match[2].trim()
    }))
    .filter((pair) => pair.term && pair.answer && pair.term.toLowerCase() !== pair.answer.toLowerCase());

  if (pairs.length >= 3) {
    return pairs.slice(0, 6);
  }

  return ocrFallbackPairs;
}

function makeQuestionOptions(correctAnswer, index) {
  const uniquePool = Array.from(
    new Set([
      correctAnswer,
      ...ocrFallbackPairs.map((pair) => pair.answer),
      'Tạm biệt',
      'Cảm ơn',
      'Phát âm',
      'Hội thoại'
    ].filter(Boolean))
  );
  const rotatedPool = [...uniquePool.slice(index), ...uniquePool.slice(0, index)];
  const options = rotatedPool.slice(0, 4);

  return options.includes(correctAnswer)
    ? options
    : [correctAnswer, ...options.filter((option) => option !== correctAnswer).slice(0, 3)];
}

function buildOcrExercises(text, sourceName = 'tài liệu') {
  return extractLearningPairs(text).slice(0, 4).map((pair, index) => ({
    id: `ocr-${index + 1}`,
    enabled: true,
    prompt: `Theo ${sourceName}, "${pair.term}" có nghĩa là gì?`,
    options: makeQuestionOptions(pair.answer, index),
    correctAnswer: pair.answer,
    explanation: `Câu hỏi được tạo từ nội dung đọc được trong ${sourceName}.`
  }));
}

function normalizeLessonStatus(status) {
  const normalized = String(status || '').toLowerCase();

  if (['done', 'active', 'locked'].includes(normalized)) {
    return normalized;
  }

  if (normalized.includes('hoàn thành')) {
    return 'done';
  }

  if (normalized.includes('đang học') || normalized.includes('active')) {
    return 'active';
  }

  // Bảng `lessons` không có cột trạng thái, nên bài đọc từ Supabase luôn rơi
  // vào nhánh này. Khóa theo thứ tự bài sẽ gắn ổ khóa "Đang khóa" lên bài thứ 3
  // trở đi của học viên ĐÃ MUA khóa — quyền học thực tế do hasLessonAccess
  // (đã mua / được giao / giảng viên) quyết định, không phải vị trí bài.
  return 'active';
}

function buildLessonsFromCourse(course) {
  if (!course) {
    return [];
  }

  const flattenedLessons = (course?.sections || [])
    .flatMap((section, sectionIndex) =>
      (section.lessons || []).map((lesson) => ({
        ...lesson,
        sectionTitle: section.title,
        // id chương trong DB — cần để lưu vị trí sau khi kéo thả trong phòng học.
        sectionId: section.id || section.databaseId || lesson.chapterId || '',
        // Khóa nhóm chương ổn định — khác sectionTitle (chuỗi), vốn có thể trùng
        // nhau giữa 2 chương nếu giáo viên đặt tên giống nhau.
        sectionIndex
      }))
    )
    .filter((lesson) => lesson.title);

  return flattenedLessons.map((lesson, index) => ({
    ...lesson,
    id: lesson.id || lesson.databaseId || `lesson-${index + 1}`,
    databaseId: lesson.databaseId || (/^[0-9a-f-]{36}$/i.test(lesson.id || '') ? lesson.id : ''),
    title: lesson.title,
    status: normalizeLessonStatus(lesson.status),
    note: lesson.note || lesson.sectionTitle || `Bước ${index + 1} trong lộ trình ${course.title}`,
    lessonNumber: lesson.lessonNumber || String(index + 1),
    exerciseType: lesson.exerciseType || lesson.type || 'Bài học',
    questionCount: Number(lesson.questionCount || lesson.exercises?.length || lesson.questions?.length || 0),
    exercises: Array.isArray(lesson.exercises)
      ? lesson.exercises
      : Array.isArray(lesson.questions)
        ? lesson.questions
        : []
  }));
}

function parseRecipients(recipientsText) {
  return String(recipientsText || '')
    .split(/[\n,;]+/)
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
}

// parseRecipients chỉ tách dòng chứ không kiểm tra định dạng, nên một dòng gõ sai
// vẫn đi thẳng vào danh sách nhận và học sinh đó âm thầm không nhận được bài.
// Kiểm tra thô ở đây để chỉ đúng dòng hỏng cho giảng viên sửa.
function isEmailLike(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
}

// Điều kiện để một câu hỏi thực sự giao được — trùng đúng bộ lọc mà
// saveAssignmentToSupabase áp dụng ngay trước khi gửi lên server.
function isAssignableQuestion(question) {
  return Boolean(
    String(question?.prompt || '').trim() &&
      (question?.options || []).filter(Boolean).length >= 2 &&
      question?.correctAnswer
  );
}

// Chuyển exerciseConfig của bài tập giao (mcq/tf/match/blank) sang model câu hỏi
// typed dùng chung với bài giảng, để học viên làm được mọi dạng chứ không chỉ MCQ.
function getAssignmentQuestions(assignment) {
  const config = assignment.exerciseConfig || {};
  const generatedQuestions = Array.isArray(config.generatedQuestions) ? config.generatedQuestions : [];

  if (generatedQuestions.length) {
    return generatedQuestions
      .filter((question) => question?.prompt)
      .map((question, index) =>
        normalizeLessonQuestion(
          {
            id: `q-${index}`,
            type: 'multiple_choice',
            prompt: question.prompt,
            options: (question.options || []).filter(Boolean),
            correctAnswer: question.correctAnswer,
            explanation: question.explanation || ''
          },
          index
        )
      );
  }

  const type = config.type || 'mcq';

  if (type === 'tf') {
    return [
      normalizeLessonQuestion({
        id: 'q-0',
        type: 'true_false',
        prompt: config.prompt || 'Nhận định sau đúng hay sai?',
        correctAnswer: /đúng|true/i.test(String(config.trueFalseAnswer || 'Đúng')) ? 'true' : 'false',
        explanation: config.explanation || ''
      })
    ];
  }

  if (type === 'match') {
    const pairs = (config.pairs || []).filter((pair) => pair?.term && pair?.answer);
    if (!pairs.length) {
      return [];
    }
    return [
      normalizeLessonQuestion({
        id: 'q-0',
        type: 'matching',
        prompt: config.prompt || 'Nối mỗi mục với đáp án phù hợp.',
        pairs,
        explanation: config.explanation || ''
      })
    ];
  }

  if (type === 'blank') {
    if (!config.blankAnswer) {
      return [];
    }
    return [
      normalizeLessonQuestion({
        id: 'q-0',
        type: 'fill_blank',
        prompt: config.blankText || config.prompt || '',
        acceptedAnswers: [config.blankAnswer],
        explanation: config.explanation || ''
      })
    ].filter((question) => question.prompt);
  }

  if (type === 'flash') {
    // Thẻ ghi nhớ không có đáp án chấm được — không tạo câu hỏi tương tác.
    return [];
  }

  return [
    normalizeLessonQuestion({
      id: 'q-0',
      type: 'multiple_choice',
      prompt: config.prompt || 'Chọn đáp án đúng.',
      options: (config.options || []).filter(Boolean),
      correctAnswer: config.correctAnswer,
      explanation: config.explanation || ''
    })
  ].filter((question) => question.prompt && question.options.length);
}

function normalizeExerciseAnswer(value) {
  return String(value || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

const OPTION_LABELS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

function normalizeExerciseOption(option, index) {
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

function getCorrectLabelFromAnswer(rawAnswer, options) {
  const normalizedAnswer = normalizeExerciseAnswer(rawAnswer);

  if (normalizedAnswer) {
    const byLabel = options.find((option) => normalizeExerciseAnswer(option.label) === normalizedAnswer);
    if (byLabel) {
      return byLabel.label;
    }
  }

  const byText = options.find(
    (option) => option.text.trim().toLowerCase() === String(rawAnswer || '').trim().toLowerCase()
  );

  return byText?.label || normalizedAnswer;
}

function createVideoQuestionOption(index, text = '') {
  return {
    label: OPTION_LABELS[index] || String(index + 1),
    text
  };
}

function createVideoQuestion(index = 0) {
  return {
    id: `video-question-${Date.now()}-${index}`,
    type: 'multiple_choice',
    prompt: '',
    options: [0, 1, 2, 3].map((optionIndex) => createVideoQuestionOption(optionIndex)),
    correctAnswer: 'A',
    acceptedAnswersText: '',
    pairsText: '',
    readingWordsText: '',
    sampleAnswer: '',
    audioUrl: '',
    audioName: '',
    explanation: ''
  };
}

// Bản ghi đã lưu (typed hoặc MCQ cũ) → state của editor. Các field danh sách được
// chuyển sang dạng text để giáo viên sửa nhanh (pairs → "trái = phải" từng dòng,
// acceptedAnswers → chuỗi phân cách dấu phẩy).
function normalizeVideoQuestionDraft(question, index = 0) {
  const normalized = normalizeLessonQuestion(question, index);
  const options = normalized.options.length
    ? normalized.options.map((option, optionIndex) => ({
        label: OPTION_LABELS[optionIndex] || String(optionIndex + 1),
        text: option.text
      }))
    : [0, 1, 2, 3].map((optionIndex) => createVideoQuestionOption(optionIndex));
  const firstOptionLabel = options[0]?.label || 'A';

  let correctAnswer = normalized.correctAnswer;
  if (normalized.type === 'multiple_choice') {
    const label = getCorrectLabelFromAnswer(normalized.correctAnswer || firstOptionLabel, options);
    correctAnswer = options.some((option) => option.label === label) ? label : firstOptionLabel;
  } else if (normalized.type === 'true_false') {
    correctAnswer = ['true', 'false'].includes(normalized.correctAnswer) ? normalized.correctAnswer : 'true';
  }

  return {
    id: String(question?.id || `video-question-${Date.now()}-${index}`).trim(),
    type: normalized.type,
    prompt: normalized.prompt,
    options,
    correctAnswer,
    acceptedAnswersText: normalized.acceptedAnswers.join(', '),
    pairsText: normalized.pairs.map((pair) => `${pair.left} = ${pair.right}`).join('\n'),
    readingWordsText: formatReadingWordsText(normalized.readingWords),
    sampleAnswer: normalized.sampleAnswer,
    audioUrl: normalized.audioUrl,
    audioName: normalized.audioName,
    imageUrl: normalized.imageUrl,
    imageName: normalized.imageName,
    // Giữ lại phần hình của câu hỏi (chữ Hán lớn, nét chữ SVG) và cờ chờ audio:
    // trình soạn không sửa các trường này nhưng lưu lại thì phải còn nguyên.
    imageHanzi: normalized.imageHanzi,
    strokeId: normalized.strokeId,
    audioPending: normalized.audioPending,
    explanation: normalized.explanation
  };
}

function prepareVideoQuestionsForSave(questions) {
  return (Array.isArray(questions) ? questions : [])
    .map((question, index) => {
      const type = LESSON_QUESTION_TYPES.some((item) => item.value === question.type)
        ? question.type
        : 'multiple_choice';

      const prompt = String(question.prompt || '').trim();
      const base = {
        id: question.id || `video-question-${index + 1}`,
        type,
        // Câu không có đề bài bị lọc bỏ ở cuối hàm — điền sẵn đề cho ô luyện đọc
        // để giáo viên bỏ trống cũng không mất câu.
        prompt: prompt || (type === 'reading' ? DEFAULT_READING_PROMPT : ''),
        options: [],
        correctAnswer: '',
        acceptedAnswers: [],
        pairs: [],
        readingWords: [],
        sampleAnswer: '',
        audioUrl: String(question.audioUrl || '').trim(),
        audioName: String(question.audioName || '').trim(),
        imageUrl: String(question.imageUrl || '').trim(),
        imageName: String(question.imageName || '').trim(),
        imageHanzi: String(question.imageHanzi || '').trim(),
        strokeId: String(question.strokeId || '').trim(),
        audioPending: Boolean(question.audioPending),
        explanation: String(question.explanation || '').trim()
      };

      if (type === 'multiple_choice') {
        const options = (Array.isArray(question.options) ? question.options : [])
          .map(normalizeExerciseOption)
          .filter((option) => option.text)
          .map((option, optionIndex) => ({
            label: OPTION_LABELS[optionIndex] || option.label || String(optionIndex + 1),
            text: option.text
          }));
        const correctAnswer = getCorrectLabelFromAnswer(question.correctAnswer, options);
        base.options = options;
        base.correctAnswer = options.some((option) => option.label === correctAnswer)
          ? correctAnswer
          : options[0]?.label || '';
      } else if (type === 'true_false') {
        base.correctAnswer = question.correctAnswer === 'false' ? 'false' : 'true';
      } else if (type === 'fill_blank' || type === 'listening') {
        base.acceptedAnswers = String(question.acceptedAnswersText || '')
          .split(',')
          .map((answer) => answer.trim())
          .filter(Boolean);
      } else if (type === 'matching') {
        base.pairs = String(question.pairsText || '')
          .split('\n')
          .map((line) => {
            const [left, right] = line.split('=');
            return { left: (left || '').trim(), right: (right || '').trim() };
          })
          .filter((pair) => pair.left && pair.right);
      } else if (type === 'writing') {
        base.sampleAnswer = String(question.sampleAnswer || '').trim();
      } else if (type === 'reading') {
        base.readingWords = parseReadingWordsText(question.readingWordsText);
      }

      return base;
    })
    .filter((question) => question.prompt);
}

function parsePastedVideoQuestions(text) {
  const blocks = [];
  let currentBlock = [];

  String(text || '')
    .split(/\r?\n/)
    .forEach((rawLine) => {
      const line = rawLine.trim();
      const startsNewQuestion = /^(?:câu|cau|question)?\s*\d+[\).:\-]\s+/i.test(line);

      if (!line) {
        if (currentBlock.length) {
          blocks.push(currentBlock);
          currentBlock = [];
        }
        return;
      }

      if (startsNewQuestion && currentBlock.length) {
        blocks.push(currentBlock);
        currentBlock = [line];
        return;
      }

      currentBlock.push(line);
    });

  if (currentBlock.length) {
    blocks.push(currentBlock);
  }

  return blocks
    .filter((lines) => lines.length)
    .map((lines, blockIndex) => {
      const promptLines = [];
      const options = [];
      let correctAnswer = '';
      let explanation = '';

      lines.forEach((line) => {
        const answerMatch = line.match(/^(?:đáp\s*án|dap\s*an|answer|correct)\s*[:：-]\s*(.+)$/i);
        const explanationMatch = line.match(/^(?:giải\s*thích|giai\s*thich|explanation)\s*[:：-]\s*(.+)$/i);
        const optionMatch = line.match(/^([A-Z])[\).:\-]\s*(.+)$/i);

        if (answerMatch) {
          correctAnswer = answerMatch[1].trim();
          return;
        }

        if (explanationMatch) {
          explanation = explanationMatch[1].trim();
          return;
        }

        if (optionMatch) {
          options.push({
            label: optionMatch[1].trim().toUpperCase(),
            text: optionMatch[2].trim()
          });
          return;
        }

        promptLines.push(line.replace(/^(?:câu|cau|question)?\s*\d+[\).:\-]?\s*/i, '').trim());
      });

      const normalizedOptions = options.length
        ? options.map((option, optionIndex) => ({
            label: OPTION_LABELS[optionIndex] || option.label || String(optionIndex + 1),
            text: option.text
          }))
        : [0, 1, 2, 3].map((optionIndex) => createVideoQuestionOption(optionIndex));
      const normalizedCorrectAnswer = getCorrectLabelFromAnswer(
        correctAnswer || normalizedOptions[0]?.label,
        normalizedOptions
      );

      return normalizeVideoQuestionDraft({
        id: `video-question-paste-${Date.now()}-${blockIndex}`,
        prompt: promptLines.join(' '),
        options: normalizedOptions,
        correctAnswer: normalizedCorrectAnswer,
        explanation
      }, blockIndex);
    })
    .filter((question) => question.prompt);
}

// Bảng giảng viên ghi chú mặc định "Bài 3 · Nhập thủ công" — "Nhập thủ công" là
// cách giảng viên đã tạo bài, học viên đọc không hiểu. Chỉ bỏ phần đó khi hiển thị.
function getDisplayLessonNote(note) {
  return String(note || '')
    .replace(/\s*·\s*Nhập thủ công\s*$/i, '')
    .trim();
}

function LessonVideoPlayer({ lesson, isTeacher, dashboardPath, pageTitle = '', pageNote = '', watch = null }) {
  const iframeRef = useRef(null);
  // Tên bài và ghi chú đã in ở đầu Phòng học (h1) — khung video chỉ nhắc lại
  // khi video có tiêu đề/ghi chú riêng khác với bài.
  const videoHeading = pageTitle
    ? lesson?.videoTitle && lesson.videoTitle !== pageTitle
      ? lesson.videoTitle
      : ''
    : lesson?.videoTitle || lesson?.title || 'Bài học';
  const videoNote = lesson?.note && lesson.note !== pageNote ? lesson.note : '';
  const rawVideoUrl = lesson?.videoUrl || lesson?.videoEmbedUrl || '';
  const videoUrl = getEmbeddableVideoUrl(rawVideoUrl);
  const videoIssue = getVideoEmbedIssue(rawVideoUrl);
  const driveViewUrl = getGoogleDriveViewUrl(rawVideoUrl);
  const isDriveVideo = isGoogleDriveUrl(rawVideoUrl);
  const accessHint = isDriveVideo ? getVideoAccessHint(rawVideoUrl) : '';

  if (!videoUrl) {
    return (
      <section className="content-card content-card--enterprise lesson-video-empty">
        <span className="eyebrow">Video bài học</span>
        {pageTitle ? null : <h2>{lesson?.title || 'Bài học'}</h2>}
        <p>
          {videoIssue ||
            (isTeacher
            ? 'Bài này chưa có link video Google Drive. Hãy mở bảng giảng viên để gắn video cho từng bài.'
            : 'Bài học này chưa có video. Chuyển sang mục Bài tập để luyện ngay.')}
        </p>
        {/* Học viên không được thấy link Drive gốc — chỉ giảng viên/admin mở để kiểm tra. */}
        {rawVideoUrl && isTeacher ? (
          <a className="button-ghost" href={rawVideoUrl} target="_blank" rel="noreferrer">
            Mở link gốc
          </a>
        ) : isTeacher ? (
          <Link className="button-ghost" to={dashboardPath || '/dashboard/teacher'}>
            Sửa video bài học
          </Link>
        ) : null}
      </section>
    );
  }

  return (
    <section className="content-card content-card--enterprise lesson-video-panel">
      <div className="section-head">
        <div>
          <span className="eyebrow">Video bài học</span>
          {videoHeading ? <h2>{videoHeading}</h2> : null}
          <p>{videoNote || 'Xem video trước, sau đó làm bài tập bên dưới.'}</p>
        </div>
        <span className="pill">{getVideoSourceLabel(rawVideoUrl)}</span>
      </div>
      <div className="lesson-video-panel__frame">
        <iframe
          ref={iframeRef}
          src={videoUrl}
          title={lesson?.videoTitle || lesson?.title || 'Video bài học'}
          allow="autoplay; fullscreen; picture-in-picture"
          referrerPolicy="no-referrer"
          allowFullScreen
        />
        {/* Trình phát Drive có nút "mở trong cửa sổ mới" ở góc trên phải, bấm vào
            là ra file Drive gốc. Lớp trong suốt này che nút đó với học viên. */}
        {isDriveVideo && !isTeacher ? <div className="lesson-video-panel__shield" aria-hidden="true" /> : null}
      </div>
      {watch ? <WatchProgress iframeRef={iframeRef} {...watch} /> : null}
      {/* Google Drive có lúc chặn người xem chưa đăng nhập, và trang không đọc được
          trạng thái bên trong khung phát nên dòng nhắc luôn hiện với video Drive. */}
      {isDriveVideo ? (
        <p className="lesson-video-panel__signin-hint">
          Nếu video yêu cầu đăng nhập, hãy đăng nhập Gmail trên trình duyệt rồi tải lại trang.
        </p>
      ) : null}
      {isDriveVideo && isTeacher ? (
        <div className="lesson-video-panel__drive-fallback">
          <a
            className="button-ghost"
            href={driveViewUrl || rawVideoUrl}
            target="_blank"
            rel="noreferrer"
          >
            Video không phát được? Mở trong tab mới
          </a>
          {isTeacher && accessHint ? (
            <p className="lesson-video-panel__access-hint">{accessHint}</p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

// Trộn ổn định vế phải của câu nối — thứ tự không đổi giữa các lần render
// nhưng khác thứ tự gốc để không lộ đáp án.
function stableShuffleValues(values, seed) {
  function hash(text) {
    let value = 0;
    for (let i = 0; i < text.length; i++) {
      value = (value * 31 + text.charCodeAt(i)) >>> 0;
    }
    return value;
  }

  return [...values].sort((left, right) => hash(`${seed}:${left}`) - hash(`${seed}:${right}`));
}

function LessonMatchingInput({ question, answer, onChange, disabled, revealAnswer }) {
  const rightOptions = useMemo(
    () => stableShuffleValues(question.pairs.map((pair) => pair.right), question.id),
    [question]
  );

  function setPairAnswer(index, value) {
    onChange({ ...(answer || {}), [index]: value });
  }

  return (
    <div className="exam-matching">
      {question.pairs.map((pair, index) => {
        const daChon = String(answer?.[index] ?? answer?.[String(index)] ?? '');
        // Chấm từng cặp: câu nối 5 cặp mà chỉ sai 1 thì phải thấy sai ở đúng
        // dòng nào, không thể chỉ báo chung một dòng "Đúng 4/5 cặp".
        const trangThai = revealAnswer ? (daChon === pair.right ? 'is-correct' : 'is-wrong') : '';

        return (
          <div key={`${pair.left}-${index}`} className={`exam-matching__row ${trangThai}`.trim()}>
            <span className="exam-matching__left">{pair.left}</span>
            <select
              className={trangThai}
              value={daChon}
              onChange={(event) => setPairAnswer(index, event.target.value)}
              disabled={disabled}
            >
              <option value="">-- Chọn --</option>
              {rightOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </div>
        );
      })}
    </div>
  );
}

// Ô nhập câu trả lời theo dạng bài — dùng chung cho bài tập bài giảng và bài tập giao.
// revealAnswer: tô màu đáp án đúng/sai trên các nút chọn (sau khi nộp hoặc giáo viên xem).
function LessonQuestionInput({ question, answer, onChange, disabled, revealAnswer }) {
  if (question.type === 'true_false') {
    const correctValue = revealAnswer ? question.correctAnswer : '';
    return (
      <div className="excel-option-grid">
        {[
          { value: 'true', label: 'Đúng' },
          { value: 'false', label: 'Sai' }
        ].map((choice) => {
          const isSelected = String(answer ?? '') === choice.value;
          return (
            <button
              key={choice.value}
              type="button"
              className={[
                'answer-pill',
                isSelected ? 'is-active' : '',
                correctValue === choice.value ? 'is-correct' : '',
                revealAnswer && isSelected && correctValue !== choice.value ? 'is-wrong' : ''
              ].filter(Boolean).join(' ')}
              aria-pressed={isSelected}
              onClick={() => onChange(choice.value)}
              disabled={disabled}
            >
              {choice.label}
            </button>
          );
        })}
      </div>
    );
  }

  if (question.type === 'fill_blank' || question.type === 'listening') {
    // Ô gõ đáp án trước đây không đổi gì sau khi nộp — sai hay đúng nhìn y hệt.
    const ketQua = revealAnswer ? scoreLessonQuestion(question, answer) : null;
    const trangThai = ketQua?.maxScore ? (ketQua.score === ketQua.maxScore ? 'is-correct' : 'is-wrong') : '';

    return (
      <input
        className={`exam-fill-input ${trangThai}`.trim()}
        type="text"
        value={String(answer ?? '')}
        placeholder={
          question.type === 'listening' ? 'Gõ lại những gì bạn nghe được...' : 'Gõ đáp án của bạn...'
        }
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
      />
    );
  }

  if (question.type === 'matching') {
    return (
      <LessonMatchingInput
        question={question}
        answer={answer}
        onChange={onChange}
        disabled={disabled}
        revealAnswer={revealAnswer}
      />
    );
  }

  // Luyện đọc: không có ô nhập, chỉ bấm từng từ để nghe phát âm.
  if (question.type === 'reading') {
    return <ReadingWordCards words={question.readingWords} />;
  }

  if (question.type === 'writing') {
    return (
      <textarea
        className="lesson-input lesson-writing-input"
        rows={4}
        value={String(answer ?? '')}
        placeholder="Viết câu trả lời của bạn..."
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
      />
    );
  }

  const correctLabel = revealAnswer ? getCorrectOptionLabel(question) : '';
  return (
    <div className="excel-option-grid">
      {question.options.map((option) => {
        const isSelected = String(answer ?? '') === option.label;
        return (
          <button
            key={`${question.id}-${option.label}`}
            type="button"
            className={[
              'answer-pill',
              isSelected ? 'is-active' : '',
              correctLabel === option.label ? 'is-correct' : '',
              revealAnswer && isSelected && correctLabel && correctLabel !== option.label ? 'is-wrong' : ''
            ].filter(Boolean).join(' ')}
            aria-pressed={isSelected}
            onClick={() => onChange(option.label)}
            disabled={disabled}
          >
            {/* Bọc chung một span: nút là flex nên dấu cách giữa nhãn và chữ có định dạng sẽ bị nuốt. */}
            <span>{option.label}. <RichText text={option.text} /></span>
          </button>
        );
      })}
    </div>
  );
}

function LessonQuestionFeedback({ question, answer }) {
  const { score, maxScore } = scoreLessonQuestion(question, answer);

  if (!maxScore) {
    if (question.type === 'writing' && question.sampleAnswer) {
      return (
        <div className="exercise-feedback">
          <strong>Đáp án mẫu:</strong> <RichText text={question.sampleAnswer} />
          {question.explanation ? <div className="exercise-feedback__note">{question.explanation}</div> : null}
        </div>
      );
    }
    return question.explanation ? <div className="exercise-feedback">{question.explanation}</div> : null;
  }

  const isCorrect = score === maxScore;
  const message = isCorrect
    ? question.type === 'matching'
      ? `Chính xác cả ${maxScore} cặp.`
      : 'Chính xác.'
    : question.type === 'matching'
      ? `Đúng ${score}/${maxScore} cặp. Đáp án: ${formatLessonCorrectAnswer(question)}`
      : `Chưa đúng. Đáp án: ${formatLessonCorrectAnswer(question)}`;

  // Câu sai phải đỏ rõ, không để chung màu xám với các dòng thông tin khác.
  return (
    <div className={isCorrect ? 'exercise-feedback success' : 'exercise-feedback error'}>
      <RichText text={message} />
      {question.explanation ? <div className="exercise-feedback__note">{question.explanation}</div> : null}
    </div>
  );
}

// Khóa HSK (tiếng Trung) mới có phần luyện nét chữ — nhận diện qua slug/tiêu đề
// vì khóa được import không mang cờ ngôn ngữ riêng. Không bắt "trung"/"hoa" đứng
// riêng: "IELTS Trung cấp" (slug ielts-trung-cap) sẽ bị nhận nhầm là khóa tiếng Trung.
function isHskCourse(course) {
  return /hsk|ti[eế]ng[\s-]*(trung|hoa)|chinese/i.test(
    [course?.slug, course?.id, course?.title].filter(Boolean).join(' ')
  );
}

const PINYIN_INITIALS = [
  ['b', 'p', 'm', 'f'],
  ['d', 't', 'n', 'l'],
  ['g', 'k', 'h'],
  ['j', 'q', 'x'],
  ['zh', 'ch', 'sh', 'r'],
  ['z', 'c', 's']
];
const PINYIN_FINALS = [
  ['a', 'o', 'e', 'i', 'u', 'ü'],
  ['ai', 'ei', 'ao', 'ou'],
  ['an', 'en', 'ang', 'eng', 'ong'],
  ['ia', 'ie', 'iao', 'iu', 'ian', 'in', 'iang', 'ing', 'iong'],
  ['ua', 'uo', 'uai', 'ui', 'uan', 'un', 'uang', 'ueng'],
  ['üe', 'üan', 'ün']
];
const PINYIN_TONES = [
  { mark: 'mā', name: 'Thanh 1 (ngang)' },
  { mark: 'má', name: 'Thanh 2 (sắc)' },
  { mark: 'mǎ', name: 'Thanh 3 (hỏi/uốn)' },
  { mark: 'mà', name: 'Thanh 4 (huyền/nặng)' },
  { mark: 'ma', name: 'Thanh nhẹ' }
];

function PinyinCell({ text }) {
  return (
    <button type="button" className="pinyin-cell" onClick={() => speakChinese(text)} title={`Nghe "${text}"`}>
      {text}
    </button>
  );
}

function PinyinReferenceTable() {
  return (
    <div className="pinyin-reference">
      <div className="pinyin-block">
        <h3>Thanh mẫu (声母)</h3>
        <div className="pinyin-rows">
          {PINYIN_INITIALS.map((row) => (
            <div key={row.join('')} className="pinyin-row">
              {row.map((item) => (
                <PinyinCell key={item} text={item} />
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="pinyin-block">
        <h3>Vận mẫu (韵母)</h3>
        <div className="pinyin-rows">
          {PINYIN_FINALS.map((row) => (
            <div key={row.join('')} className="pinyin-row">
              {row.map((item) => (
                <PinyinCell key={item} text={item} />
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="pinyin-block">
        <h3>Thanh điệu (声调)</h3>
        <div className="pinyin-row">
          {PINYIN_TONES.map((tone) => (
            <button
              key={tone.mark}
              type="button"
              className="pinyin-cell pinyin-cell--tone"
              onClick={() => speakChinese(tone.mark)}
              title={tone.name}
            >
              <strong>{tone.mark}</strong>
              <small>{tone.name}</small>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function LessonReadingPanel({ lesson }) {
  const items = Array.isArray(lesson?.readingItems) ? lesson.readingItems : [];
  const ttsSupported = typeof window !== 'undefined' && Boolean(window.speechSynthesis);

  return (
    <section className="content-card content-card--enterprise reading-panel">
      <div className="section-head">
        <div>
          <span className="eyebrow">{lesson.pinyinTable ? 'Bảng phiên âm' : 'Luyện đọc'}</span>
          <h2>{lesson.exerciseType || 'Luyện đọc'}</h2>
          <p>
            {ttsSupported
              ? 'Bấm vào từng ô để nghe phát âm mẫu (giọng đọc tiếng Trung của trình duyệt), rồi đọc nhắc lại. Xong bấm “Bài tiếp theo” bên dưới.'
              : 'Đọc theo từng mục bên dưới, rồi bấm “Bài tiếp theo”.'}
          </p>
        </div>
        <span className="pill">{lesson.pinyinTable ? 'Bảng tra' : `${items.length} mục`}</span>
      </div>

      {lesson.pinyinTable ? <PinyinReferenceTable /> : null}

      {items.length ? (
        <div className="reading-grid">
          {items.map((item, index) => (
            <button
              type="button"
              key={`${item}-${index}`}
              className="reading-card"
              onClick={() => speakChinese(item)}
              title={`Nghe "${item}"`}
            >
              <span className="reading-card__text">{item}</span>
              {ttsSupported ? <span className="reading-card__play" aria-hidden="true">🔊</span> : null}
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}

// File nghe + ảnh đính kèm. Dùng ở hai chỗ: trong khung bài tập, và trong phần
// Video khi chủ đề không có tab bài tập nào — bài chỉ có mỗi ảnh thì trước đây
// không hiện ra ở đâu cả, vì khối này nằm lọt trong khung bài tập.
function LessonAssetStrip({ audioUrl, audioName, imageUrl, imageName, fallbackAlt }) {
  if (!audioUrl && !imageUrl) {
    return null;
  }

  return (
    <div className="lesson-asset-strip">
      {audioUrl ? (
        <div className="lesson-upload-box">
          <strong>{audioName || 'File nghe'}</strong>
          <ListeningAudio src={audioUrl} label={audioName || 'File nghe'} className="lesson-audio" />
        </div>
      ) : null}
      {imageUrl ? (
        <div className="lesson-upload-box">
          <strong>{imageName || 'Ảnh minh họa'}</strong>
          <img
            className="lesson-image-preview"
            src={imageUrl}
            alt={imageName || fallbackAlt || 'Ảnh đề bài'}
            loading="lazy"
          />
        </div>
      ) : null}
    </div>
  );
}

// Ghi chú tab ngắn nằm gọn dưới tiêu đề; dài hoặc nhiều dòng (bài đọc, đoạn văn
// điền từ, dàn ý bài viết) thì cần khối riêng có cuộn, không thì đè lên nút số câu.
function isPassageNote(note) {
  const text = String(note || '');
  return text.length > 160 || text.includes('\n');
}

// `tab` là một tab bài tập của chủ đề (model mới). Không truyền `tab` thì rơi về
// danh sách câu hỏi phẳng trên lesson (model cũ) — giữ nguyên cách gọi cũ.
export function LessonExercisePreview({ lesson, tab, isTeacher, onSubmitted }) {
  const source = tab || lesson;
  const questions = useMemo(
    () => (Array.isArray(source?.exercises) ? source.exercises : []).map(normalizeLessonQuestion),
    [source?.exercises]
  );
  // Bài làm dở được giữ trên máy theo từng chủ đề + tab: đổi sang tab khác,
  // xem video rồi quay lại, hay lỡ tải lại trang đều không mất câu đã làm.
  const progressKey = isTeacher ? '' : getExerciseProgressKey(lesson?.id, tab?.id);
  const restoreProgress = () => {
    const stored = progressKey ? readStoredJson(progressKey, null) : null;
    const storedChecked = stored?.checked || {};
    return {
      answers: stored?.answers || {},
      checked: storedChecked,
      // Giáo viên thêm câu sau khi học viên làm xong thì bài chưa tính là xong.
      submitted:
        Boolean(stored?.submitted) &&
        questions.every((question) => question.type === 'reading' || storedChecked[question.id])
    };
  };
  const [answers, setAnswers] = useState(() => restoreProgress().answers);
  // Chấm từng câu ngay khi làm xong câu đó: { [questionId]: true }.
  const [checked, setChecked] = useState(() => restoreProgress().checked);
  const [submitted, setSubmitted] = useState(() => restoreProgress().submitted);
  const loadedKeyRef = useRef(progressKey);

  // Đổi chủ đề hoặc đổi tab bài tập: nạp bài làm của chủ đề/tab mới.
  useEffect(() => {
    if (loadedKeyRef.current === progressKey) return;
    loadedKeyRef.current = progressKey;
    const restored = restoreProgress();
    setAnswers(restored.answers);
    setChecked(restored.checked);
    setSubmitted(restored.submitted);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [progressKey]);

  useEffect(() => {
    if (!progressKey || loadedKeyRef.current !== progressKey) return;
    if (!Object.keys(answers).length && !Object.keys(checked).length) {
      removeStoredValue(progressKey);
      return;
    }
    writeStoredJson(progressKey, { answers, checked, submitted });
  }, [progressKey, answers, checked, submitted]);

  if (!questions.length) {
    return null;
  }

  // Tài nguyên của tab (model mới) ưu tiên hơn tài nguyên chung của chủ đề,
  // nhưng vẫn rơi về tài nguyên của cả bài khi tab không có riêng — ô "File
  // nghe nếu có" của bài học chỉ có một chỗ nhập, trong khi mọi bài đăng qua
  // màn Confirm đều có tab, nên nếu không rơi về thì audio không bao giờ hiện.
  const audioUrl = source?.audioUrl || lesson?.audioUrl || '';
  const imageUrl = source?.imageUrl || lesson?.imageUrl || '';

  // Câu luyện đọc không có gì để chấm → coi như đã xong.
  const isQuestionChecked = (question, checkedMap = checked) =>
    question.type === 'reading' || Boolean(checkedMap[question.id]);
  const checkedCount = questions.filter((question) => isQuestionChecked(question)).length;
  const result = scoreLessonQuestions(questions, answers);

  function resetAll() {
    setAnswers({});
    setChecked({});
    setSubmitted(false);
  }

  // Chấm một câu; khi câu cuối cùng được chấm thì báo điểm cả bài (một lần).
  function checkQuestion(questionId, nextAnswers) {
    const nextChecked = { ...checked, [questionId]: true };
    setChecked(nextChecked);
    if (!submitted && questions.every((question) => isQuestionChecked(question, nextChecked))) {
      setSubmitted(true);
      const finalResult = scoreLessonQuestions(questions, nextAnswers);
      // Điểm được đẩy lên để lưu kèm tiến độ → số sao của bài học.
      // Kèm tabId để điểm của các tab trong cùng chủ đề được cộng
      // dồn thay vì tab nộp sau ghi đè tab nộp trước.
      onSubmitted?.({ score: finalResult.score, maxScore: finalResult.maxScore, tabId: tab?.id || '', answers: nextAnswers });
    }
  }

  function setAnswer(question, value) {
    const nextAnswers = { ...answers, [question.id]: value };
    setAnswers(nextAnswers);
  }

  return (
    <section className="content-card content-card--enterprise excel-lesson-panel">
      <div className="section-head">
        <div>
          <span className="eyebrow">{tab ? 'Bài tập' : 'Câu hỏi của video'}</span>
          <h2>{tab?.title || lesson.exerciseType || 'Bài luyện sau video'}</h2>
          <p>
            {tab?.note && !isPassageNote(tab.note)
              ? <RichText text={tab.note} />
              : `${questions.length} câu hỏi được giáo viên giao riêng cho bài học này.`}
          </p>
        </div>
        <span className="pill">{questions.length} câu</span>
      </div>

      {/* Ghi chú dài (bài đọc, đoạn văn có chỗ trống, dàn ý) hiện thành khối riêng, giữ xuống dòng. */}
      {tab?.note && isPassageNote(tab.note) ? <RichText as="div" className="lesson-passage" text={tab.note} /> : null}

      <LessonAssetStrip
        audioUrl={audioUrl}
        audioName={source.audioName || lesson?.audioName}
        imageUrl={imageUrl}
        imageName={source.imageName || lesson?.imageName}
        fallbackAlt={lesson?.title}
      />

      <div className="excel-exercise-list">
        {questions.map((question, index) => (
          <article key={question.id} className="excel-exercise-row">
            <div className="excel-exercise-row__head">
              <span>Câu {index + 1}</span>
              <strong><RichText text={question.prompt || `Mục ${index + 1}`} /></strong>
              <span className="pill lesson-question__type">{getLessonQuestionTypeLabel(question.type)}</span>
            </div>

            {question.imageHanzi ? (
              <button
                type="button"
                className="lesson-question__hanzi"
                onClick={() => speakChinese(question.imageHanzi)}
                title={`Nghe "${question.imageHanzi}"`}
              >
                {question.imageHanzi}
              </button>
            ) : null}

            {/* Hình nét chữ thay cho ảnh gốc đã mất khi import HSK. */}
            {question.strokeId && getStrokeById(question.strokeId) ? (
              <div className="lesson-question__stroke">
                <StrokeGlyph stroke={getStrokeById(question.strokeId)} size={132} />
              </div>
            ) : null}

            {/* Ảnh riêng của câu (dạng "nhìn hình chọn từ"). */}
            {question.imageUrl ? (
              <div className="lesson-question__image">
                <img
                  src={question.imageUrl}
                  alt={question.imageName || `Ảnh minh họa câu ${index + 1}`}
                  loading="lazy"
                />
              </div>
            ) : null}

            {question.audioUrl ? (
              <div className="lesson-question__audio">
                <ListeningAudio src={question.audioUrl} label={`Câu ${index + 1}`} />
              </div>
            ) : question.audioPending ? (
              <div className="lesson-question__audio-pending">
                🎧 Câu nghe — file âm thanh sẽ sớm được cập nhật. Bạn vẫn có thể chọn đáp án.
              </div>
            ) : null}

            <LessonQuestionInput
              question={question}
              answer={answers[question.id]}
              onChange={(value) => setAnswer(question, value)}
              disabled={isTeacher || isQuestionChecked(question)}
              revealAnswer={isTeacher || isQuestionChecked(question)}
            />

            {/* Chọn/gõ đáp án xong (vẫn đổi được) rồi bấm kiểm tra riêng câu đó. */}
            {!isTeacher && !isQuestionChecked(question) ? (
              <div className="excel-exercise-row__check">
                <button
                  type="button"
                  className="button-ghost"
                  onClick={() => checkQuestion(question.id, answers)}
                  disabled={!isLessonQuestionAnswered(question, answers[question.id])}
                >
                  Kiểm tra câu này
                </button>
              </div>
            ) : null}

            {!isTeacher && checked[question.id] ? (
              <LessonQuestionFeedback question={question} answer={answers[question.id]} />
            ) : null}

            <div className="excel-exercise-row__meta">
              {isTeacher && formatLessonCorrectAnswer(question) ? (
                <span className="pill">Đáp án: <RichText text={formatLessonCorrectAnswer(question)} /></span>
              ) : null}
              {question.explanation && isTeacher ? <small>{question.explanation}</small> : null}
            </div>
          </article>
        ))}
      </div>

      {!isTeacher && questions.length ? (
        <div className="excel-lesson-panel__footer">
          <span>
            {submitted
              ? result.maxScore
                ? `Kết quả: ${result.score}/${result.maxScore} điểm${
                    result.selfGradedCount ? ` · ${result.selfGradedCount} câu tự đối chiếu` : ''
                  }`
                : 'Đã xong — hãy tự đối chiếu với đáp án mẫu.'
              : `${checkedCount}/${questions.length} câu đã làm`}
          </span>
          {checkedCount > 0 ? (
            <button type="button" className="button-ghost" onClick={resetAll}>
              Làm lại
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

// Hai phần độc lập của một chủ đề: Video và Bài tập. Bấm "Bài tập" mới trải ra
// danh sách tab con ("Bài tập ngữ pháp 1", "Bài tập nghe 2"...), mỗi tab con là
// một đề riêng — tránh đổ toàn bộ 7-8 bài tập ra cùng một màn hình.
export function LessonTabbedContent({ lesson, courseId = '', isTeacher, dashboardPath, onExercisesSubmitted, watch = null }) {
  const tabs = useMemo(() => buildLessonTabs(lesson), [lesson]);
  const videoTab = useMemo(() => getVideoTab(tabs), [tabs]);
  const exerciseTabs = useMemo(() => getExerciseTabs(tabs), [tabs]);

  // Chủ đề không có video lẫn nội dung đọc thì phần Video chỉ là một ô "Chưa
  // có video" — mở thẳng phần Bài tập để học viên khỏi phải bấm thêm một lần.
  const hasVideo = Boolean(videoTab?.videoUrl || lesson?.videoUrl || lesson?.videoEmbedUrl);
  const videoPartIsEmpty =
    !hasVideo &&
    !(videoTab?.readingItems?.length || lesson?.readingItems?.length) &&
    !(videoTab?.pinyinTable || lesson?.pinyinTable);

  // Bài không có video thì dùng bộ flashcard cùng chủ đề (nếu khóa có) thay video.
  const { set: flashcardSet, loading: flashcardLoading } = useLessonFlashcardSet({
    courseId,
    chapterTitle: lesson?.sectionTitle,
    enabled: !hasVideo
  });
  // Không có video, nội dung đọc hay flashcard thì ẩn hẳn mục Video — không hiện
  // ô "chưa có video". Riêng bài không có tab bài tập mà có file nghe/ảnh thì
  // vẫn giữ mục này vì file đó chỉ hiện ở đây.
  const hasLessonAssets = Boolean(lesson?.audioUrl || lesson?.imageUrl);
  const hideVideoPart =
    videoPartIsEmpty && !flashcardSet && !flashcardLoading && (exerciseTabs.length > 0 || !hasLessonAssets);
  const defaultPart = hideVideoPart ? 'exercise' : 'video';

  const [selectedPart, setActivePart] = useState(defaultPart);
  const activePart = hideVideoPart ? 'exercise' : selectedPart;
  const [activeExerciseTabId, setActiveExerciseTabId] = useState(exerciseTabs[0]?.id || '');

  // Đổi chủ đề → quay lại phần mặc định và chọn lại tab bài tập đầu tiên.
  useEffect(() => {
    setActivePart(defaultPart);
    setActiveExerciseTabId('');
  }, [lesson?.id, defaultPart]);

  // Giữ tab con hợp lệ khi giáo viên vừa thêm/xóa tab.
  useEffect(() => {
    setActiveExerciseTabId((previous) =>
      previous && exerciseTabs.some((tab) => tab.id === previous) ? previous : exerciseTabs[0]?.id || ''
    );
  }, [exerciseTabs]);

  const activeExerciseTab =
    exerciseTabs.find((tab) => tab.id === activeExerciseTabId) || exerciseTabs[0] || null;
  const totalQuestions = exerciseTabs.reduce((total, tab) => total + countLessonTabQuestions(tab), 0);
  const videoContentTab = videoTab || {};
  const readingLesson = {
    ...lesson,
    readingItems: videoContentTab.readingItems?.length ? videoContentTab.readingItems : lesson?.readingItems,
    pinyinTable: videoContentTab.pinyinTable || lesson?.pinyinTable
  };
  const hasReadingContent =
    Boolean(readingLesson.pinyinTable) || Boolean(readingLesson.readingItems?.length);

  return (
    <div className="lesson-tabs">
      <div className="lesson-tabs__parts" role="tablist" aria-label="Nội dung chủ đề">
        {hideVideoPart ? null : (
          <button
            type="button"
            role="tab"
            aria-selected={activePart === 'video'}
            className={`lesson-tabs__part ${activePart === 'video' ? 'is-active' : ''}`}
            onClick={() => setActivePart('video')}
          >
            <span className="lesson-tabs__part-label">
              {flashcardSet ? 'Flashcard từ vựng' : hasVideo || flashcardLoading ? 'Video bài học' : 'Nội dung bài học'}
            </span>
            <span className="lesson-tabs__part-meta">
              {flashcardSet
                ? `${flashcardSet.cards.length} thẻ`
                : hasVideo
                  ? 'Đã có video'
                  : hasReadingContent
                    ? 'Nội dung đọc'
                    : 'Tài liệu'}
            </span>
          </button>
        )}

        <button
          type="button"
          role="tab"
          aria-selected={activePart === 'exercise'}
          className={`lesson-tabs__part ${activePart === 'exercise' ? 'is-active' : ''}`}
          onClick={() => setActivePart('exercise')}
        >
          <span className="lesson-tabs__part-label">Bài tập</span>
          <span className="lesson-tabs__part-meta">
            {exerciseTabs.length
              ? `${exerciseTabs.length} bài · ${totalQuestions} câu`
              : 'Chưa có bài tập'}
          </span>
        </button>
      </div>

      {activePart === 'video' ? (
        <div className="lesson-tabs__panel">
          {flashcardSet ? (
            <LessonFlashcardPanel set={flashcardSet} />
          ) : flashcardLoading ? (
            <section className="content-card content-card--enterprise video-question-empty">
              <p>Đang tải nội dung bài học...</p>
            </section>
          ) : !hasVideo ? null : (
            <LessonVideoPlayer
              watch={watch}
              lesson={{
                ...lesson,
                videoUrl: videoContentTab.videoUrl || lesson?.videoUrl,
                videoTitle: videoContentTab.videoTitle || lesson?.videoTitle,
                note: videoContentTab.note || lesson?.note
              }}
              isTeacher={isTeacher}
              dashboardPath={dashboardPath}
              pageTitle={lesson?.title}
              pageNote={lesson?.note}
            />
          )}
          {hasReadingContent ? <LessonReadingPanel lesson={readingLesson} /> : null}

          {/* Chủ đề không có tab bài tập thì file nghe/ảnh của bài không có chỗ
              nào để hiện — đưa xuống ngay dưới phần nội dung. */}
          {!exerciseTabs.length ? (
            <LessonAssetStrip
              audioUrl={lesson?.audioUrl}
              audioName={lesson?.audioName}
              imageUrl={lesson?.imageUrl}
              imageName={lesson?.imageName}
              fallbackAlt={lesson?.title}
            />
          ) : null}
        </div>
      ) : (
        <div className="lesson-tabs__panel">
          {exerciseTabs.length ? (
            <>
              {/* Tab con chỉ trải ra khi đang ở phần Bài tập */}
              <div className="lesson-tabs__subtabs" role="tablist" aria-label="Các bài tập của chủ đề">
                {exerciseTabs.map((tab, index) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={tab.id === activeExerciseTab?.id}
                    className={`lesson-tabs__subtab ${tab.id === activeExerciseTab?.id ? 'is-active' : ''}`}
                    onClick={() => setActiveExerciseTabId(tab.id)}
                  >
                    <span className="lesson-tabs__subtab-index">{index + 1}</span>
                    <span className="lesson-tabs__subtab-title">{tab.title}</span>
                    <span className="lesson-tabs__subtab-count">{countLessonTabQuestions(tab)}</span>
                  </button>
                ))}
              </div>

              {activeExerciseTab && countLessonTabQuestions(activeExerciseTab) ? (
                <LessonExercisePreview
                  key={activeExerciseTab.id}
                  lesson={lesson}
                  tab={activeExerciseTab}
                  isTeacher={isTeacher}
                  onSubmitted={onExercisesSubmitted}
                />
              ) : (
                <section className="content-card content-card--enterprise video-question-empty">
                  <span className="eyebrow">Bài tập</span>
                  <h2>{activeExerciseTab?.title || 'Bài tập'} chưa có câu hỏi</h2>
                  <p>Giảng viên chưa thêm câu hỏi cho tab này.</p>
                </section>
              )}
            </>
          ) : (
            <section className="content-card content-card--enterprise video-question-empty">
              <span className="eyebrow">Bài tập</span>
              <h2>Chủ đề này chưa có bài tập</h2>
              <p>
                {isTeacher
                  ? 'Mở phần quản lý bên dưới để thêm tab bài tập cho chủ đề.'
                  : hideVideoPart
                    ? 'Giảng viên chưa giao bài tập cho chủ đề này.'
                    : 'Giảng viên chưa giao bài tập cho chủ đề này. Hãy xem hết video trước.'}
              </p>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

function QuestionAudioField({ question, lessonId, onChange }) {
  return (
    <AudioUploadField
      label={
        question.type === 'listening'
          ? 'File nghe của câu hỏi (học viên nghe rồi gõ lại)'
          : 'File nghe của câu hỏi (tùy chọn)'
      }
      audioUrl={question.audioUrl}
      audioName={question.audioName}
      onUploaded={({ audioUrl, audioName }) => onChange({ audioUrl, audioName })}
      onClear={() => onChange({ audioUrl: '', audioName: '' })}
      upload={(file, onProgress) => uploadLessonAudio(file, lessonId, onProgress)}
    />
  );
}

function QuestionImageField({ question, lessonId, onChange }) {
  return (
    <ImageUploadField
      label="Ảnh của câu hỏi (tùy chọn)"
      bucketHint="course-images"
      imageUrl={question.imageUrl || ''}
      imageName={question.imageName || ''}
      onUploaded={({ imageUrl, imageName }) => onChange({ imageUrl, imageName })}
      onClear={() => onChange({ imageUrl: '', imageName: '' })}
      upload={(file) => uploadLessonImage(file, lessonId)}
    />
  );
}

export function VideoQuestionEditor({ lesson, saving, status, onSave }) {
  const lessonQuestionsKey = useMemo(() => JSON.stringify(lesson?.exercises || []), [lesson?.exercises]);
  const [draftQuestions, setDraftQuestions] = useState(() =>
    (lesson?.exercises || []).map(normalizeVideoQuestionDraft)
  );
  const [pasteText, setPasteText] = useState('');
  const [pasteStatus, setPasteStatus] = useState('');
  const [importStatus, setImportStatus] = useState('');
  // Mốc so sánh lấy từ chính bản nháp lúc nạp (câu thiếu id được sinh id theo
  // giờ, dựng lại từ lesson sẽ ra id khác và luôn bị coi là đã sửa).
  const savedQuestionsRef = useRef(null);
  if (savedQuestionsRef.current === null) {
    savedQuestionsRef.current = JSON.stringify(draftQuestions);
  }
  useUnsavedChangesWarning(
    JSON.stringify(draftQuestions) !== savedQuestionsRef.current || Boolean(pasteText.trim())
  );

  useEffect(() => {
    const nextDraft = (lesson?.exercises || []).map(normalizeVideoQuestionDraft);
    savedQuestionsRef.current = JSON.stringify(nextDraft);
    setDraftQuestions(nextDraft);
    setPasteText('');
    setPasteStatus('');
    setImportStatus('');
  }, [lesson?.id, lessonQuestionsKey]);

  function updateQuestion(questionId, patch) {
    setDraftQuestions((previous) =>
      previous.map((question) => (question.id === questionId ? { ...question, ...patch } : question))
    );
  }

  function updateOption(questionId, optionIndex, value) {
    setDraftQuestions((previous) =>
      previous.map((question) => {
        if (question.id !== questionId) {
          return question;
        }

        const nextOptions = question.options.map((option, index) =>
          index === optionIndex ? { ...option, text: value } : option
        );

        return {
          ...question,
          options: nextOptions
        };
      })
    );
  }

  function addQuestion() {
    setDraftQuestions((previous) => [...previous, createVideoQuestion(previous.length + 1)]);
    setPasteStatus('');
  }

  function deleteQuestion(questionId) {
    setDraftQuestions((previous) => previous.filter((question) => question.id !== questionId));
    setPasteStatus('');
  }

  function addOption(questionId) {
    setDraftQuestions((previous) =>
      previous.map((question) => {
        if (question.id !== questionId) {
          return question;
        }

        return {
          ...question,
          options: [...question.options, createVideoQuestionOption(question.options.length)]
        };
      })
    );
  }

  function removeOption(questionId, optionIndex) {
    setDraftQuestions((previous) =>
      previous.map((question) => {
        if (question.id !== questionId) {
          return question;
        }

        const nextOptions = question.options
          .filter((_, index) => index !== optionIndex)
          .map((option, index) => ({
            label: OPTION_LABELS[index] || String(index + 1),
            text: option.text
          }));
        const hasCorrectAnswer = nextOptions.some((option) => option.label === question.correctAnswer);

        return {
          ...question,
          options: nextOptions,
          correctAnswer: hasCorrectAnswer ? question.correctAnswer : nextOptions[0]?.label || ''
        };
      })
    );
  }

  function handlePasteQuestions() {
    const parsedQuestions = parsePastedVideoQuestions(pasteText);

    if (!parsedQuestions.length) {
      setPasteStatus('Chưa đọc được câu hỏi nào từ nội dung dán.');
      return;
    }

    setDraftQuestions((previous) => [...previous, ...parsedQuestions]);
    setPasteText('');
    setPasteStatus(`Đã thêm ${parsedQuestions.length} câu hỏi từ nội dung dán.`);
  }

  async function handleExcelQuestionsFile(file) {
    if (!file) return;
    setImportStatus('');

    try {
      if (!/\.(xls|xlsx)$/i.test(file.name)) {
        setImportStatus('Vui lòng chọn file Excel .xls hoặc .xlsx.');
        return;
      }

      const { parseExcelQuestionFile } = await import('../lib/excelCourseParser');
      const parsedQuestions = await parseExcelQuestionFile(file);

      if (!parsedQuestions.length) {
        setImportStatus('File Excel chưa có câu hỏi hợp lệ. Dùng cột Câu hỏi, A, B, C, D, Đáp án, Giải thích.');
        return;
      }

      const nextQuestions = parsedQuestions.map((question, index) =>
        normalizeVideoQuestionDraft(
          {
            ...question,
            id: `video-question-excel-${Date.now()}-${index}`,
            explanation: question.explanation || question.note || ''
          },
          index
        )
      );

      setDraftQuestions((previous) => [...previous, ...nextQuestions]);
      setImportStatus(`Đã thêm ${nextQuestions.length} câu hỏi từ ${file.name}.`);
    } catch {
      setImportStatus('Không thể đọc file Excel. Hãy kiểm tra lại cấu trúc file.');
    }
  }

  function handleSave() {
    const nextQuestions = prepareVideoQuestionsForSave(draftQuestions);
    setDraftQuestions(nextQuestions.map(normalizeVideoQuestionDraft));
    onSave(nextQuestions);
  }

  return (
    <section className="content-card content-card--enterprise video-question-panel">
      <div className="video-question-panel__head">
        <div>
          <span className="eyebrow">Giao bài cho video</span>
          <h2>Câu hỏi dưới video này</h2>
          <p>Thêm, dán, sửa hoặc xóa câu hỏi của bài học này.</p>
        </div>
        <div className="video-question-panel__toolbar">
          <label className="button-ghost video-question-file-button">
            Nhập Excel
            <input
              type="file"
              accept=".xls,.xlsx"
              onChange={(event) => {
                void handleExcelQuestionsFile(event.target.files?.[0]);
                event.target.value = '';
              }}
            />
          </label>
          <button type="button" className="button-ghost" onClick={addQuestion}>
            Thêm câu hỏi
          </button>
          <button type="button" className="button" onClick={handleSave} disabled={saving}>
            {saving ? 'Đang lưu...' : 'Lưu câu hỏi'}
          </button>
        </div>
      </div>

      <div className="video-question-panel__paste">
        <label className="auth-field">
          <span>Dán nhiều câu hỏi</span>
          <textarea
            rows={5}
            className="lesson-input"
            value={pasteText}
            onChange={(event) => setPasteText(event.target.value)}
            placeholder={`Câu 1: Từ nào phù hợp với "hello"?
A. xin chào
B. tạm biệt
C. cảm ơn
Đáp án: A
Giải thích: Hello nghĩa là xin chào.`}
          />
        </label>
        <button type="button" className="button-ghost" onClick={handlePasteQuestions} disabled={!pasteText.trim()}>
          Tách câu hỏi từ nội dung dán
        </button>
        {pasteStatus ? <div className="exercise-feedback">{pasteStatus}</div> : null}
        {importStatus ? <div className="exercise-feedback">{importStatus}</div> : null}
      </div>

      {draftQuestions.length ? (
        <div className="video-question-list">
          {draftQuestions.map((question, questionIndex) => (
            <article key={question.id} className="video-question-card">
              <div className="video-question-card__head">
                <span>Câu {questionIndex + 1}</span>
                <select
                  className="video-question-type-select"
                  value={question.type}
                  onChange={(event) => updateQuestion(question.id, { type: event.target.value })}
                >
                  {LESSON_QUESTION_TYPES.map((type) => (
                    <option key={type.value} value={type.value}>
                      {type.label}
                    </option>
                  ))}
                </select>
                <button type="button" className="button-ghost video-question-card__delete" onClick={() => deleteQuestion(question.id)}>
                  Xóa câu này
                </button>
              </div>

              <label className="auth-field">
                <span>Nội dung câu hỏi</span>
                <textarea
                  rows={3}
                  className="lesson-input"
                  value={question.prompt}
                  onChange={(event) => updateQuestion(question.id, { prompt: event.target.value })}
                  placeholder="Nhập câu hỏi học viên sẽ thấy ngay dưới video"
                />
              </label>

              {/* Mọi dạng câu đều gắn được file nghe: câu trắc nghiệm "nghe rồi
                  chọn đáp án" cũng cần audio, không riêng dạng Nghe & gõ lại. */}
              <QuestionAudioField
                question={question}
                lessonId={lesson?.databaseId || lesson?.id}
                onChange={(patch) => updateQuestion(question.id, patch)}
              />

              <QuestionImageField
                question={question}
                lessonId={lesson?.databaseId || lesson?.id}
                onChange={(patch) => updateQuestion(question.id, patch)}
              />

              {question.type === 'multiple_choice' ? (
                <div className="video-question-options">
                  <div className="video-question-options__head">
                    <span>Lựa chọn đáp án</span>
                    <button type="button" className="button-ghost" onClick={() => addOption(question.id)}>
                      Thêm lựa chọn
                    </button>
                  </div>

                  {question.options.length ? (
                    question.options.map((option, optionIndex) => (
                      <div key={`${question.id}-${option.label}-${optionIndex}`} className="video-question-option">
                        <label className="video-question-option__correct">
                          <input
                            type="radio"
                            name={`correct-${question.id}`}
                            checked={question.correctAnswer === option.label}
                            onChange={() => updateQuestion(question.id, { correctAnswer: option.label })}
                          />
                          <span>{option.label}</span>
                        </label>
                        <input
                          type="text"
                          className="lesson-input"
                          value={option.text}
                          onChange={(event) => updateOption(question.id, optionIndex, event.target.value)}
                          placeholder={`Đáp án ${option.label}`}
                        />
                        <button
                          type="button"
                          className="button-ghost video-question-option__delete"
                          onClick={() => removeOption(question.id, optionIndex)}
                        >
                          Xóa
                        </button>
                      </div>
                    ))
                  ) : (
                    <div className="empty-state">Câu hỏi này chưa có lựa chọn. Có thể lưu dạng tự luận hoặc thêm lựa chọn để chấm trắc nghiệm.</div>
                  )}
                </div>
              ) : null}

              {question.type === 'true_false' ? (
                <label className="auth-field">
                  <span>Đáp án đúng</span>
                  <select
                    className="lesson-input"
                    value={question.correctAnswer}
                    onChange={(event) => updateQuestion(question.id, { correctAnswer: event.target.value })}
                  >
                    <option value="true">Đúng</option>
                    <option value="false">Sai</option>
                  </select>
                </label>
              ) : null}

              {question.type === 'fill_blank' || question.type === 'listening' ? (
                <label className="auth-field">
                  <span>
                    {question.type === 'listening'
                      ? 'Đáp án đúng — nội dung học viên phải nghe và gõ lại (nhiều cách viết thì phân cách bằng dấu phẩy)'
                      : 'Đáp án chấp nhận (phân cách bằng dấu phẩy)'}
                  </span>
                  <input
                    type="text"
                    className="lesson-input"
                    value={question.acceptedAnswersText}
                    onChange={(event) => updateQuestion(question.id, { acceptedAnswersText: event.target.value })}
                    placeholder={
                      question.type === 'listening' ? 'I go to school every day' : 'hello world, hello-world'
                    }
                  />
                  {question.type === 'fill_blank' ? (
                    <small className="field-hint">Dùng ____ trong câu hỏi để đánh dấu chỗ trống.</small>
                  ) : null}
                </label>
              ) : null}

              {question.type === 'matching' ? (
                <label className="auth-field">
                  <span>Các cặp nối (mỗi dòng: Vế trái = Vế phải)</span>
                  <textarea
                    rows={4}
                    className="lesson-input"
                    value={question.pairsText}
                    onChange={(event) => updateQuestion(question.id, { pairsText: event.target.value })}
                    placeholder={'dog = con chó\ncat = con mèo'}
                  />
                </label>
              ) : null}

              {question.type === 'reading' ? (
                <label className="auth-field">
                  <span>Các từ luyện đọc (mỗi dòng một từ)</span>
                  <textarea
                    rows={5}
                    className="lesson-input"
                    value={question.readingWordsText}
                    onChange={(event) => updateQuestion(question.id, { readingWordsText: event.target.value })}
                    placeholder={'你好 | nǐ hǎo | xin chào\n很好 | hěn hǎo | rất tốt\n不忙'}
                  />
                  <small className="field-hint">
                    Thứ tự: chữ Hán | phiên âm | nghĩa. Phiên âm và nghĩa bỏ trống được. Học viên bấm vào từng
                    ô để nghe phát âm — dạng này không tính điểm.
                  </small>
                </label>
              ) : null}

              {question.type === 'writing' ? (
                <label className="auth-field">
                  <span>Đáp án mẫu (hiện cho học viên sau khi nộp để tự đối chiếu)</span>
                  <textarea
                    rows={3}
                    className="lesson-input"
                    value={question.sampleAnswer}
                    onChange={(event) => updateQuestion(question.id, { sampleAnswer: event.target.value })}
                    placeholder="Viết câu trả lời mẫu..."
                  />
                </label>
              ) : null}

              <label className="auth-field">
                <span>Giải thích sau khi làm bài</span>
                <textarea
                  rows={2}
                  className="lesson-input"
                  value={question.explanation}
                  onChange={(event) => updateQuestion(question.id, { explanation: event.target.value })}
                  placeholder="Giải thích ngắn gọn để học viên hiểu đáp án"
                />
              </label>
            </article>
          ))}
        </div>
      ) : (
        <div className="empty-state">
          Chưa có câu hỏi nào dưới video này. Bấm thêm câu hỏi hoặc dán nhiều câu ở trên để bắt đầu.
        </div>
      )}

      {status?.text ? (
        <div className={status.type === 'success' ? 'exercise-feedback success' : 'exercise-feedback'}>
          {status.text}
        </div>
      ) : null}
    </section>
  );
}

// Bảng quản lý tab của giảng viên: thêm / đổi tên / sắp xếp / xóa tab bài tập,
// và sửa câu hỏi của từng tab bằng đúng trình soạn câu hỏi cũ.
export function LessonTabManager({ lesson, saving, status, onSave }) {
  const tabsKey = useMemo(
    () => JSON.stringify(lesson?.tabs || lesson?.exercises || []),
    [lesson?.tabs, lesson?.exercises]
  );
  const [draftTabs, setDraftTabs] = useState(() => buildLessonTabs(lesson));
  const [selectedTabId, setSelectedTabId] = useState('');
  // Tab đang mở ô đổi tên, và tab đang bung cụm thao tác phụ (↑ ↓ Xóa). Mỗi lúc
  // chỉ một tab — bày hết mọi nút của mọi tab ra là thứ làm bảng này rối.
  const [renamingTabId, setRenamingTabId] = useState('');
  const [openActionsTabId, setOpenActionsTabId] = useState('');

  useEffect(() => {
    setDraftTabs(buildLessonTabs(lesson));
  }, [lesson?.id, tabsKey]);

  // Chỉ bỏ chọn khi CHUYỂN SANG BÀI KHÁC. Trước đây effect trên reset luôn
  // selectedTabId theo tabsKey, mà lưu câu hỏi xong là tabsKey đổi — nên vừa bấm
  // lưu ở tab 3 là bị đá về tab 1.
  useEffect(() => {
    setSelectedTabId('');
    setRenamingTabId('');
    setOpenActionsTabId('');
  }, [lesson?.id]);

  const exerciseTabs = getExerciseTabs(draftTabs);
  const videoTab = getVideoTab(draftTabs);
  const selectedTab = exerciseTabs.find((tab) => tab.id === selectedTabId) || exerciseTabs[0] || null;
  // Vị trí trong toàn bộ danh sách — dùng để khóa nút ↑/↓ ở hai đầu.
  const selectedTabIndex = selectedTab ? exerciseTabs.findIndex((tab) => tab.id === selectedTab.id) : -1;

  // Đổi tên / đổi thứ tự / xóa tab chỉ nằm trong bản nháp cho tới khi bấm "Lưu
  // cấu trúc tab" (sửa câu hỏi thì lưu ngay). Hai kiểu lưu khác nhau mà không
  // báo gì thì giảng viên tưởng đã lưu rồi và bỏ đi mất.
  const hasUnsavedStructure = useMemo(
    () => JSON.stringify(serializeLessonTabs(draftTabs)) !== JSON.stringify(serializeLessonTabs(buildLessonTabs(lesson))),
    [draftTabs, lesson]
  );
  useUnsavedChangesWarning(hasUnsavedStructure);

  const tabPagination = usePagination(exerciseTabs, { pageSize: 5, resetKey: lesson?.id || '' });

  function patchTab(tabId, patch) {
    setDraftTabs((previous) => previous.map((tab) => (tab.id === tabId ? { ...tab, ...patch } : tab)));
  }

  function addExerciseTab() {
    setDraftTabs((previous) => {
      const nextTab = createExerciseTab(previous);
      setSelectedTabId(nextTab.id);
      return [...previous, nextTab];
    });
  }

  function deleteTab(tabId) {
    setDraftTabs((previous) => previous.filter((tab) => tab.id !== tabId));
    setSelectedTabId('');
  }

  // Đổi chỗ trong danh sách tab bài tập, giữ nguyên vị trí tab video.
  function moveTab(tabId, direction) {
    setDraftTabs((previous) => {
      const order = getExerciseTabs(previous);
      const index = order.findIndex((tab) => tab.id === tabId);
      const target = index + direction;

      if (index < 0 || target < 0 || target >= order.length) {
        return previous;
      }

      const reordered = [...order];
      [reordered[index], reordered[target]] = [reordered[target], reordered[index]];

      let cursor = 0;
      return previous.map((tab) => (tab.kind === 'exercise' ? reordered[cursor++] : tab));
    });
  }

  function saveTabs(nextTabs) {
    setDraftTabs(nextTabs);
    onSave(serializeLessonTabs(nextTabs));
  }

  function handleSaveTabQuestions(tabId, questions) {
    saveTabs(draftTabs.map((tab) => (tab.id === tabId ? { ...tab, exercises: questions } : tab)));
  }

  return (
    <section className="content-card content-card--enterprise lesson-tab-manager">
      <div className="section-head">
        <div>
          <span className="eyebrow">Quản lý chủ đề</span>
          <h2>Các tab của chủ đề này</h2>
          <p>
            Mỗi chủ đề gồm 1 tab video và tuỳ ý tab bài tập độc lập. Đặt tên dễ nhận diện như
            &ldquo;Bài tập ngữ pháp 1&rdquo;, &ldquo;Bài tập nghe 2&rdquo;.
          </p>
        </div>
        <div className="video-question-panel__toolbar">
          {hasUnsavedStructure ? (
            <span className="pill lesson-tab-manager__dirty" role="status">
              Chưa lưu thay đổi tab
            </span>
          ) : null}
          <button type="button" className="button-ghost" onClick={addExerciseTab}>
            + Thêm tab bài tập
          </button>
          <button
            type="button"
            className={hasUnsavedStructure ? 'button' : 'button-ghost'}
            onClick={() => saveTabs(draftTabs)}
            disabled={saving || !hasUnsavedStructure}
          >
            {saving ? 'Đang lưu...' : 'Lưu cấu trúc tab'}
          </button>
        </div>
      </div>

      {videoTab ? (
        <div className="lesson-tab-manager__row lesson-tab-manager__row--video">
          <span className="pill">Video</span>
          <label className="auth-field lesson-tab-manager__field">
            <span>Link video bài học</span>
            <input
              className="lesson-input"
              value={videoTab.videoUrl}
              onChange={(event) => patchTab(videoTab.id, { videoUrl: event.target.value })}
              placeholder="Dán link Google Drive / YouTube"
            />
          </label>
        </div>
      ) : null}

      {exerciseTabs.length ? (
        <>
        {/* Thanh tab thật: bấm tab nào thì bên dưới hiện đúng nội dung tab đó.
            Trước đây mọi tab đều bung ra thành một hàng riêng kèm nút và trình
            soạn câu hỏi, nên màn hình dài ra theo số tab. */}
        <div className="lesson-tab-manager__strip" role="tablist" aria-label="Tab bài tập của chủ đề">
          {tabPagination.pageItems.map((tab) => {
            // Số thứ tự tính theo TOÀN BỘ danh sách, không theo trang.
            const index = exerciseTabs.findIndex((current) => current.id === tab.id);
            const isSelected = tab.id === selectedTab?.id;

            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`tab-chip-${tab.id}`}
                aria-selected={isSelected}
                aria-controls={`tab-panel-${tab.id}`}
                className={`lesson-tab-manager__chip ${isSelected ? 'is-selected' : ''}`}
                onClick={() => setSelectedTabId(tab.id)}
              >
                <span className="lesson-tab-manager__pick" aria-hidden="true">{index + 1}</span>
                <span className="lesson-tab-manager__name">{tab.title}</span>
                <span className="pill">{countLessonTabQuestions(tab)} câu</span>
              </button>
            );
          })}
        </div>
        <PaginationControls {...tabPagination} label="tab bài tập" />

        {selectedTab ? (
          <div
            className="lesson-tab-manager__panel"
            role="tabpanel"
            id={`tab-panel-${selectedTab.id}`}
            aria-labelledby={`tab-chip-${selectedTab.id}`}
          >
            <div className="lesson-tab-manager__row is-selected">
              <span className="lesson-tab-manager__name">{selectedTab.title}</span>
              <span className="pill">{countLessonTabQuestions(selectedTab)} câu</span>
              <div className="lesson-tab-manager__actions">
                <button
                  type="button"
                  className="button-ghost"
                  aria-pressed={renamingTabId === selectedTab.id}
                  onClick={() => setRenamingTabId(renamingTabId === selectedTab.id ? '' : selectedTab.id)}
                >
                  Sửa tab
                </button>
                {/* ↑ ↓ Xóa nằm sau một nút: nút Xóa mà đứng sẵn cạnh nút hay bấm
                    nhất thì sớm muộn cũng có người bấm nhầm. */}
                <button
                  type="button"
                  className="button-ghost"
                  aria-expanded={openActionsTabId === selectedTab.id}
                  aria-label={`Thêm thao tác cho tab ${selectedTab.title}`}
                  onClick={() =>
                    setOpenActionsTabId(openActionsTabId === selectedTab.id ? '' : selectedTab.id)
                  }
                >
                  ⋯
                </button>
                {openActionsTabId === selectedTab.id ? (
                  <>
                    <button
                      type="button"
                      className="button-ghost"
                      onClick={() => moveTab(selectedTab.id, -1)}
                      disabled={selectedTabIndex === 0}
                      aria-label="Đưa tab lên trên"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="button-ghost"
                      onClick={() => moveTab(selectedTab.id, 1)}
                      disabled={selectedTabIndex === exerciseTabs.length - 1}
                      aria-label="Đưa tab xuống dưới"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="button-ghost danger"
                      // Trình soạn câu hỏi ngay bên dưới cũng có nút "Xóa" cho
                      // từng lựa chọn — nhãn này để không ai nhầm hai thứ.
                      aria-label={`Xóa tab ${selectedTab.title}`}
                      onClick={async () => {
                        if (
                          countLessonTabQuestions(selectedTab) > 0 &&
                          !await confirmDialog(
                            `Xóa tab "${selectedTab.title}" cùng ${countLessonTabQuestions(selectedTab)} câu hỏi bên trong?`
                          )
                        ) {
                          return;
                        }
                        deleteTab(selectedTab.id);
                      }}
                    >
                      Xóa
                    </button>
                  </>
                ) : null}
              </div>
            </div>

            {renamingTabId === selectedTab.id ? (
              <div className="lesson-tab-manager__rename">
                <label className="auth-field lesson-tab-manager__field">
                  <span>Tên tab</span>
                  <input
                    className="lesson-input"
                    value={selectedTab.title}
                    autoFocus
                    onChange={(event) => patchTab(selectedTab.id, { title: event.target.value })}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === 'Escape') {
                        event.preventDefault();
                        setRenamingTabId('');
                      }
                    }}
                    placeholder="VD: Bài tập ngữ pháp 1"
                  />
                </label>
                <button type="button" className="button-ghost" onClick={() => setRenamingTabId('')}>
                  Xong
                </button>
              </div>
            ) : null}

            <div className="lesson-tab-manager__editor">
              <h3>Câu hỏi của &ldquo;{selectedTab.title}&rdquo;</h3>
              <VideoQuestionEditor
                key={selectedTab.id}
                lesson={{
                  id: `${lesson?.id || 'lesson'}:${selectedTab.id}`,
                  databaseId: lesson?.databaseId,
                  exercises: selectedTab.exercises
                }}
                saving={saving}
                status={null}
                onSave={(questions) => handleSaveTabQuestions(selectedTab.id, questions)}
              />
            </div>
          </div>
        ) : null}
        </>
      ) : (
        <div className="empty-state">
          Chủ đề chưa có tab bài tập nào. Bấm &ldquo;Thêm tab bài tập&rdquo; để tạo tab đầu tiên.
        </div>
      )}

      {status?.text ? (
        <div className={status.type === 'success' ? 'exercise-feedback success' : 'exercise-feedback'}>
          {status.text}
        </div>
      ) : null}

    </section>
  );
}

function StudentAssignmentPlayer({ assignment, attempt, saving, error, onSubmit }) {
  const questions = useMemo(() => getAssignmentQuestions(assignment), [assignment]);
  const [answers, setAnswers] = useState(() => attempt?.answers || {});
  // Đã nộp thì khóa bài và hiện đáp án; bấm "Làm lại" mới mở ô nhập và ẩn đáp
  // án đi — không thì học viên vừa nhìn đáp án vừa sửa bài rồi nộp lại.
  const [retrying, setRetrying] = useState(false);
  const showResult = Boolean(attempt) && !retrying;

  useEffect(() => {
    setAnswers(attempt?.answers || {});
    setRetrying(false);
  }, [assignment.id, attempt?.submittedAt]);

  function startRetry() {
    setAnswers({});
    setRetrying(true);
  }

  const answeredCount = questions.filter((question) =>
    isLessonQuestionAnswered(question, answers[question.id])
  ).length;
  const canSubmit = !showResult && questions.length > 0 && answeredCount === questions.length;

  function updateAnswer(questionId, answer) {
    setAnswers((previous) => ({
      ...previous,
      [questionId]: answer
    }));
  }

  function handleSubmit() {
    const result = scoreLessonQuestions(questions, answers);
    onSubmit(assignment, answers, result);
  }

  if (!questions.length) {
    return (
      <div className="assignment-player">
        <p className="empty-state">Bài giao này chưa có câu hỏi để làm trực tiếp.</p>
      </div>
    );
  }

  return (
    <div className="assignment-player">
      {showResult ? (
        <div className="exercise-feedback success">
          Lần nộp gần nhất: {attempt.score}/{attempt.maxScore} điểm.
        </div>
      ) : null}

      <div className="generated-question-preview">
        {questions.map((question, index) => (
          <article key={question.id} className="generated-question-preview__item">
            <div className="excel-exercise-row__head">
              <strong>Câu {index + 1}. <RichText text={question.prompt} /></strong>
              <span className="pill lesson-question__type">{getLessonQuestionTypeLabel(question.type)}</span>
            </div>

            {question.audioUrl ? (
              <div className="lesson-question__audio">
                <ListeningAudio src={question.audioUrl} label={`Câu ${index + 1}`} />
              </div>
            ) : null}

            <LessonQuestionInput
              question={question}
              answer={answers[question.id]}
              onChange={(value) => updateAnswer(question.id, value)}
              disabled={showResult || saving}
              revealAnswer={showResult}
            />

            {showResult ? <LessonQuestionFeedback question={question} answer={answers[question.id]} /> : null}
          </article>
        ))}
      </div>

      {error ? (
        <p className="auth-message auth-message--error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="assignment-player__footer">
        {showResult ? (
          <>
            <span>Đã nộp bài</span>
            <button type="button" className="button-ghost" onClick={startRetry} disabled={saving}>
              Làm lại
            </button>
          </>
        ) : (
          <>
            <span>
              {answeredCount}/{questions.length} câu đã trả lời
              {answeredCount < questions.length ? ' — trả lời hết các câu để nộp bài' : ''}
            </span>
            <button type="button" className="button" onClick={handleSubmit} disabled={!canSubmit || saving}>
              {saving ? 'Đang nộp...' : attempt ? 'Nộp lại bài' : 'Nộp bài'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function LearningEmptyState({ role, loading }) {
  const dashboardPath = getDashboardPathForRole(role);
  const dashboardLabel =
    role === 'admin' ? 'Mở bảng quản trị' : role === 'teacher' ? 'Mở bảng giảng viên' : 'Mở bảng học viên';
  const roleLabel = role === 'teacher' ? 'Giáo viên' : role === 'admin' ? 'Quản trị viên' : 'Học sinh';
  const eyebrowLabel = loading ? 'Đang kiểm tra' : role === 'student' ? 'Phòng học trống' : 'Phòng học quản lý';
  const titleLabel =
    loading
      ? 'Đang tải phòng học'
      : role === 'student'
        ? 'Chưa có khóa học nào trong phòng học'
        : 'Khóa học này chưa có bài học nào được xuất bản';
  const descriptionLabel = loading
    ? ''
    : role === 'student'
      ? 'Khóa học bạn đã mua sẽ hiện tại đây.'
      : 'Bạn vẫn có thể mở bảng điều khiển để tạo bài học đầu tiên, gắn video và giao bài tập cho học viên.';

  return (
    <div className="page learning-page">
      <section className="learning-empty-screen">
        <div className="learning-empty-screen__copy">
          <span className="eyebrow">{eyebrowLabel}</span>
          <h1>{titleLabel}</h1>
          {descriptionLabel ? <p>{descriptionLabel}</p> : null}

          {!loading ? (
            <div className="learning-empty-screen__actions">
              <Link className="button" to="/courses">
                Xem danh mục khóa học
              </Link>
              <Link className="button-ghost" to={dashboardPath}>
                {dashboardLabel}
              </Link>
            </div>
          ) : null}
        </div>

        <div className="learning-empty-screen__panel">
          <article>
            <span>Khóa học</span>
            <strong>{loading ? '...' : '0'}</strong>
          </article>
          <article>
            <span>Bài học</span>
            <strong>{loading ? '...' : '0'}</strong>
          </article>
          <article>
            <span>Vai trò</span>
            <strong>{loading ? '...' : roleLabel}</strong>
          </article>
        </div>
      </section>
    </div>
  );
}

const SELECT_COURSE_STYLE = { width: '100%', padding: '0.5rem', marginTop: '0.25rem', marginBottom: '0.25rem', borderRadius: '0.5rem', border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: '1rem', fontWeight: 'bold' };
const PILL_ROW_STYLE = { display: 'flex', gap: '0.5rem', marginTop: '0.75rem', flexWrap: 'wrap', alignItems: 'center' };
const TOOLBAR_STYLE = { marginLeft: 'auto', display: 'flex', gap: '0.5rem' };
const SMALL_BUTTON_STYLE = { padding: '0.25rem 0.75rem', fontSize: '0.8rem' };
const UPLOAD_LABEL_STYLE = { padding: '0.25rem 0.75rem', fontSize: '0.8rem', cursor: 'pointer', margin: 0 };
const HIDDEN_INPUT_STYLE = { display: 'none' };

export default function LearningPage() {
  usePageTitle('Phòng học');
  const { courseId, lessonId } = useParams();
  const navigate = useNavigate();
  const auth = useAuth();
  const currentRole = getEffectiveRole(auth);
  const currentEmail = auth.user?.email || '';
  const routeCourseKey = courseId || '';
  const courseOptions = useMemo(
    () => getCourseOptions(currentRole === 'teacher' ? auth.user?.id : ''),
    [auth.user?.id, currentRole]
  );
  const learningRoomScope = `${auth.user?.id || 'anon'}:${currentRole || 'roleless'}`;
  const cachedRoomState = readLearningRoomCache(routeCourseKey, learningRoomScope);

  const [currentCourse, setCurrentCourse] = useState(() => cachedRoomState?.currentCourse || null);
  const [lessons, setLessons] = useState(() => cachedRoomState?.lessons || []);
  const [selectedLessonId, setSelectedLessonId] = useState(() => cachedRoomState?.selectedLessonId || lessonId || '');
  // Bật phần "Luyện nét chữ Hán" ghim đầu thanh bên (thay cho nội dung bài học).
  const [showStrokePractice, setShowStrokePractice] = useState(false);
  const [loadingCourse, setLoadingCourse] = useState(() => !cachedRoomState);
  const [audioMap, setAudioMap] = useState(() => readStoredJson(storageKeys.audioByLesson, {}));
  const [fileMap, setFileMap] = useState(() => readStoredJson(storageKeys.filesByLesson, {}));
  const [purchasedCourses, setPurchasedCourses] = useState(() => readStoredJson(storageKeys.purchasedCourses, []));
  const [availableCourses, setAvailableCourses] = useState(() => cachedRoomState?.availableCourses || []);
  const [teacherAssignments, setTeacherAssignments] = useState([]);
  const [studentAssignments, setStudentAssignments] = useState([]);
  const [assignmentAttempts, setAssignmentAttempts] = useState({});
  const [loadingAssignments, setLoadingAssignments] = useState(false);
  const [assignmentRefreshTick, setAssignmentRefreshTick] = useState(0);
  const [showTeacherStudentView, setShowTeacherStudentView] = useState(false);
  const [teacherDraft, setTeacherDraft] = useState(getInitialTeacherDraft);
  const [teacherSource, setTeacherSource] = useState({ type: 'sample', name: 'Tài liệu mẫu', url: '' });
  const [driveLink, setDriveLink] = useState('');
  const [ocrText, setOcrText] = useState(defaultOcrText);
  const [ocrStatus, setOcrStatus] = useState('ready');
  const [generatedExercises, setGeneratedExercises] = useState(() => buildOcrExercises(defaultOcrText, 'Tài liệu mẫu'));
  const [teacherSaving, setTeacherSaving] = useState(false);
  const [teacherSaveStatus, setTeacherSaveStatus] = useState({ type: '', text: '' });
  const [assignmentStudioOpen, setAssignmentStudioOpen] = useState(false);
  // Chế độ sửa của phòng học. Tắt thì phòng học hiện đúng như mắt học viên,
  // nên giảng viên dùng luôn nó để xem trước mà không phải rời trang.
  const [roomEditMode, setRoomEditMode] = useState(false);
  const [reorderStatus, setReorderStatus] = useState({ type: '', text: '' });
  const [lessonProgressMap, setLessonProgressMap] = useState({});
  // Khóa đã tải xong tiến độ: chưa tải xong thì chưa khóa bài nào, tránh nháy ổ khóa.
  const [progressCourseId, setProgressCourseId] = useState('');
  const [rewards, setRewards] = useState(null);
  // Bài nộp chưa gửi được (mất mạng) để học viên bấm gửi lại.
  const [unsentExercise, setUnsentExercise] = useState(null);
  const [progressSaving, setProgressSaving] = useState(false);
  const [progressError, setProgressError] = useState('');
  // Lần lưu tiến độ bị hỏng ({ lesson, result }) để học viên bấm lưu lại.
  const [unsavedProgress, setUnsavedProgress] = useState(null);
  const [assignmentSavingId, setAssignmentSavingId] = useState('');
  const [assignmentErrors, setAssignmentErrors] = useState({});
  const [lessonQuestionSaving, setLessonQuestionSaving] = useState(false);
  const [lessonQuestionStatus, setLessonQuestionStatus] = useState({ type: '', text: '' });

  useEffect(() => {
    writeStoredJson(storageKeys.audioByLesson, audioMap);
    writeStoredJson(storageKeys.filesByLesson, fileMap);
    writeStoredJson(storageKeys.purchasedCourses, purchasedCourses);
  }, [audioMap, fileMap, purchasedCourses]);

  useEffect(() => {
    const nextCachedRoomState = readLearningRoomCache(routeCourseKey, learningRoomScope);

    if (nextCachedRoomState) {
      if (nextCachedRoomState.currentCourse) {
        setCurrentCourse(nextCachedRoomState.currentCourse);
      }
      setLessons(Array.isArray(nextCachedRoomState.lessons) ? nextCachedRoomState.lessons : []);
      setAvailableCourses(Array.isArray(nextCachedRoomState.availableCourses) ? nextCachedRoomState.availableCourses : []);
      setSelectedLessonId(
        nextCachedRoomState.selectedLessonId || lessonId || nextCachedRoomState.lessons?.[0]?.id || ''
      );
    }
  }, [lessonId, learningRoomScope, routeCourseKey]);

  const lastLoadedUserIdRef = useRef(null);
  const lastLoadedRoleRef = useRef(null);
  // Khung nội dung bài học: trên điện thoại danh sách bài nằm phía trên, chọn
  // bài xong phải cuộn xuống đây, không thì người học tưởng bấm không ăn.
  const learningStageRef = useRef(null);
  const availableCoursesRef = useRef(availableCourses);
  const purchasedCoursesRef = useRef(purchasedCourses);
  const cacheWriteTimerRef = useRef(null);
  availableCoursesRef.current = availableCourses;
  purchasedCoursesRef.current = purchasedCourses;
  // Điểm từng tab bài tập đã nộp, theo chủ đề: { [lessonId]: { [tabId]: {...} } }.
  // Dùng để cộng dồn điểm của cả chủ đề khi lưu tiến độ.
  const lessonTabScoresRef = useRef({});

  useEffect(() => {
    if (!auth.ready) {
      return undefined;
    }

    let active = true;

    async function loadCourse() {
      const nextCachedRoomState = readLearningRoomCache(routeCourseKey, learningRoomScope);
      if (!nextCachedRoomState) {
        setLoadingCourse(true);
      }

      try {
        const canBrowseAllCourses = currentRole === 'teacher' || currentRole === 'admin';
        const userChanged = auth.user?.id !== lastLoadedUserIdRef.current || currentRole !== lastLoadedRoleRef.current;
        let localManagedCourses = canBrowseAllCourses ? readAllTeacherManagedCourses() : [];

        let catalog = availableCoursesRef.current;
        let nextOwnedCourseIds = purchasedCoursesRef.current;
        let routeCourse = null;

        if (userChanged || !catalog.length || !nextOwnedCourseIds.length) {
          const [fetchedCatalog, fetchedRouteCourse] = await Promise.all([
            getCourseCatalog(),
            routeCourseKey ? getCourseBySlug(routeCourseKey) : Promise.resolve(null)
          ]);
          catalog = fetchedCatalog;
          routeCourse = fetchedRouteCourse;
          nextOwnedCourseIds = await getOwnedCourseIds(auth.user?.id, catalog);

          lastLoadedUserIdRef.current = auth.user?.id;
          lastLoadedRoleRef.current = currentRole;
        } else {
          routeCourse = routeCourseKey ? await getCourseBySlug(routeCourseKey) : null;
        }

        // Bản nháp local từng đồng bộ nhưng khóa đã bị xóa trên server: bỏ đi, không
        // thì phòng học mở mặc định vào một khóa ma (trùng tên, sửa không lưu được).
        // Danh mục rỗng (lỗi mạng) thì giữ nguyên để không giấu nhầm bản nháp thật.
        // Bản nháp CHƯA từng đồng bộ (VD "Khóa học video từ Drive") cũng không được
        // làm khóa mặc định: học viên không thấy nó, sửa ở đây không lưu lên server.
        if (catalog.length) {
          localManagedCourses = reconcileManagedCourses(
            localManagedCourses,
            catalog.map((course) => ({ id: course.databaseId || course.id }))
          ).filter((course) => /^[0-9a-f-]{36}$/i.test(String(course?.databaseId || '')));
        }

        const ownedCourseKeySet = new Set(nextOwnedCourseIds.map((courseKey) => String(courseKey).toLowerCase()));
        const ownedCourses = catalog.filter((course) =>
          getCourseAccessKeys(course).some((courseKey) => ownedCourseKeySet.has(courseKey))
        );
        const accessibleCourses = canBrowseAllCourses ? catalog : ownedCourses;
        const fallbackCourse = localManagedCourses[0] || accessibleCourses[0] || (canBrowseAllCourses ? catalog[0] : null);
        const fallbackCourseKey = getCourseRouteKey(fallbackCourse);
        const nextCourse =
          routeCourse ||
          (canBrowseAllCourses && localManagedCourses[0]
            ? await getCourseBySlug(getCourseRouteKey(localManagedCourses[0]))
            : null) ||
          (fallbackCourseKey ? await getCourseBySlug(fallbackCourseKey) : null) ||
          fallbackCourse ||
          null;
        const teacherFallbackCourse = !nextCourse && canBrowseAllCourses
          ? createTeacherFallbackCourse(courseOptions, routeCourseKey)
          : null;
        let resolvedCourse = nextCourse || teacherFallbackCourse;
        if (resolvedCourse && canBrowseAllCourses && buildLessonsFromCourse(resolvedCourse).length === 0) {
          resolvedCourse = createTeacherWorkspaceFallback(resolvedCourse, routeCourseKey);
        }
        const nextLessons = resolvedCourse ? buildLessonsFromCourse(resolvedCourse) : [];

        if (active) {
          setCurrentCourse(resolvedCourse);
          setLessons(nextLessons);
          setAvailableCourses(
            accessibleCourses.length
              ? accessibleCourses
              : resolvedCourse
                ? [resolvedCourse]
                : []
          );
          setSelectedLessonId((previousLessonId) => {
            if (lessonId && nextLessons.some((lesson) => lesson.id === lessonId)) {
              return lessonId;
            }

            if (previousLessonId && nextLessons.some((lesson) => lesson.id === previousLessonId)) {
              return previousLessonId;
            }

            if (nextCachedRoomState?.selectedLessonId && nextLessons.some((lesson) => lesson.id === nextCachedRoomState.selectedLessonId)) {
              return nextCachedRoomState.selectedLessonId;
            }

            return nextLessons.find((lesson) => lesson.status === 'active')?.id || nextLessons[0]?.id || '';
          });
          setPurchasedCourses(nextOwnedCourseIds);
          writeLearningRoomCache(routeCourseKey, learningRoomScope, {
            currentCourse: resolvedCourse,
            lessons: nextLessons,
            selectedLessonId:
              lessonId && nextLessons.some((lesson) => lesson.id === lessonId)
                ? lessonId
                : nextCachedRoomState?.selectedLessonId && nextLessons.some((lesson) => lesson.id === nextCachedRoomState.selectedLessonId)
                  ? nextCachedRoomState.selectedLessonId
                  : nextLessons.find((lesson) => lesson.status === 'active')?.id || nextLessons[0]?.id || '',
            availableCourses: accessibleCourses
          });
          if (resolvedCourse) {
            setTeacherDraft((previous) => ({
              ...previous,
              courseKey: resolvedCourse.id || routeCourseKey,
              courseTitle: resolvedCourse.title || previous.courseTitle
            }));
          }
        }
      } catch {
        if (active) {
          if (!nextCachedRoomState) {
            setCurrentCourse(null);
            setLessons([]);
            setSelectedLessonId('');
            setPurchasedCourses([]);
            setAvailableCourses([]);
          }
        }
      } finally {
        if (active) {
          setLoadingCourse(false);
        }
      }
    }

    void loadCourse();

    return () => {
      active = false;
    };
  }, [auth.ready, auth.user?.id, currentRole, learningRoomScope, routeCourseKey]);

  useEffect(() => {
    if (!routeCourseKey || loadingCourse || !currentCourse) {
      return;
    }

    clearTimeout(cacheWriteTimerRef.current);
    cacheWriteTimerRef.current = setTimeout(() => {
      writeLearningRoomCache(routeCourseKey, learningRoomScope, {
        currentCourse,
        lessons,
        selectedLessonId,
        availableCourses
      });
    }, 300);

    return () => clearTimeout(cacheWriteTimerRef.current);
  }, [availableCourses, currentCourse, lessons, learningRoomScope, loadingCourse, routeCourseKey, selectedLessonId]);

  useEffect(() => {
    if (!lessons.length) {
      if (selectedLessonId) {
        setSelectedLessonId('');
      }
      return;
    }

    const lessonFromRoute = lessonId && lessons.find((lesson) => lesson.id === lessonId);
    const currentSelection = lessons.find((lesson) => lesson.id === selectedLessonId);
    const nextLesson = lessonFromRoute || currentSelection || lessons.find((lesson) => lesson.status === 'active') || lessons[0];

    if (nextLesson?.id && nextLesson.id !== selectedLessonId) {
      setSelectedLessonId(nextLesson.id);
    }
  }, [lessonId, lessons, selectedLessonId]);

  useEffect(() => {
    let active = true;

    async function loadAssignments() {
      setLoadingAssignments(true);
      const teacherId = auth.user?.id;
      const email = auth.user?.email;

      try {
        if (teacherId) {
          const nextTeacherAssignments = await getAssignmentsForTeacher(teacherId);
          if (active) {
            setTeacherAssignments(nextTeacherAssignments);
          }
        }

        if (email) {
          const [nextStudentAssignments, nextAttempts] = await Promise.all([
            getAssignmentsForStudent(email, purchasedCourses),
            getAssignmentAttemptsForStudent(auth.user?.id, email)
          ]);
          if (active) {
            setStudentAssignments(nextStudentAssignments);
            setAssignmentAttempts(
              nextAttempts.reduce(
                (attemptMap, attempt) => ({
                  ...attemptMap,
                  [attempt.assignmentId]: attempt
                }),
                {}
              )
            );
          }
        }
      } finally {
        if (active) {
          setLoadingAssignments(false);
        }
      }
    }

    void loadAssignments();

    return () => {
      active = false;
    };
  }, [auth.user?.id, auth.user?.email, purchasedCourses, assignmentRefreshTick]);

  useEffect(() => {
    function refreshAssignments(event) {
      if (event?.type === 'storage' && event.key !== MOCK_ASSIGNMENTS_STORAGE_KEY) {
        return;
      }

      setAssignmentRefreshTick((currentTick) => currentTick + 1);
    }

    window.addEventListener('lesson-assignments-updated', refreshAssignments);
    window.addEventListener('storage', refreshAssignments);

    return () => {
      window.removeEventListener('lesson-assignments-updated', refreshAssignments);
      window.removeEventListener('storage', refreshAssignments);
    };
  }, []);

  useEffect(() => {
    let active = true;

    async function loadProgress() {
      if (!currentCourse?.id || !lessons.length) {
        setLessonProgressMap({});
        return;
      }

      const nextProgress = await getLessonProgress({
        studentId: auth.user?.id,
        studentEmail: auth.user?.email,
        courseKey: currentCourse.id,
        lessons
      });

      if (active) {
        setLessonProgressMap(nextProgress);
        setProgressCourseId(currentCourse.id);
      }
    }

    void loadProgress();

    return () => {
      active = false;
    };
  }, [auth.user?.id, auth.user?.email, currentCourse?.id, lessons]);

  const currentLesson = useMemo(() => lessons.find((lesson) => lesson.id === selectedLessonId) || lessons[0] || null, [lessons, selectedLessonId]);
  const currentLessonExercises = useMemo(() => Array.isArray(currentLesson?.exercises) ? currentLesson.exercises : [], [currentLesson]);
  const lessonIndex = useMemo(() => lessons.findIndex((lesson) => lesson.id === selectedLessonId), [selectedLessonId, lessons]);
  const currentCourseId = currentCourse?.id || routeCourseKey || '';
  const lessonStorageId = currentCourseId && selectedLessonId ? `${currentCourseId}:${selectedLessonId}` : '';
  const studyCourseOptions = useMemo(() => {
    const optionMap = new Map();
    availableCourses.forEach((course) => {
      const courseKey = getCourseRouteKey(course);
      if (courseKey) {
        optionMap.set(String(courseKey).toLowerCase(), course);
      }
    });

    if (currentCourse) {
      const currentKey = getCourseRouteKey(currentCourse);
      if (currentKey && !optionMap.has(String(currentKey).toLowerCase())) {
        optionMap.set(String(currentKey).toLowerCase(), currentCourse);
      }
    }

    return Array.from(optionMap.values());
  }, [availableCourses, currentCourse]);
  const teacherCourseOptions = useMemo(() => 
    currentCourse && !courseOptions.some((course) => course.key === currentCourseId)
      ? [{ key: currentCourseId, title: currentCourse.title }, ...courseOptions]
      : courseOptions, [currentCourse, courseOptions, currentCourseId]);
  const isTeacher = currentRole === 'teacher' || currentRole === 'admin';

  const rewardCourseId = currentCourse?.databaseId || '';
  const accessToken = auth.session?.access_token || '';
  const rewardCourseIdRef = useRef(rewardCourseId);
  rewardCourseIdRef.current = rewardCourseId;
  const accessTokenRef = useRef(accessToken);
  accessTokenRef.current = accessToken;

  // Cúp, chuỗi ngày học, chứng chỉ. Không áp dụng (giảng viên, chưa mua khóa) thì null.
  useEffect(() => {
    let active = true;
    setRewards(null);
    setUnsentExercise(null);
    if (isTeacher) return undefined;
    getCourseRewards(rewardCourseId, accessTokenRef.current).then((next) => {
      if (active) setRewards(next);
    });
    return () => {
      active = false;
    };
  }, [rewardCourseId, isTeacher, Boolean(accessToken)]);

  function applyRewards(next) {
    if (next && next.courseId === rewardCourseIdRef.current) setRewards(next);
  }

  async function sendExerciseForCups(submission) {
    setUnsentExercise(null);
    try {
      applyRewards(await submitExerciseForCups(submission, accessToken));
    } catch (error) {
      console.warn('[sendExerciseForCups]', error?.message || error);
      setUnsentExercise(submission);
    }
  }
  // Admin quản lý mọi khóa; giảng viên chỉ sửa khóa do mình phụ trách.
  // Không để UI hiện nút rồi để API từ chối khiến thao tác có vẻ không hoạt động.
  const canManageCurrentCourse = canManageCourse({
    role: currentRole,
    userId: auth.user?.id,
    course: currentCourse
  });

  // Đổi sang khóa mình không phụ trách (hoặc bị hạ quyền giữa chừng) thì chế
  // độ sửa phải tắt theo, không để trạng thái cũ đứng lại trên khóa mới.
  useEffect(() => {
    if (!canManageCurrentCourse) {
      setRoomEditMode(false);
    }
  }, [canManageCurrentCourse, currentCourseId]);

  const purchasedCourseSet = useMemo(() => new Set(purchasedCourses.map((courseKey) => String(courseKey).toLowerCase())), [purchasedCourses]);
  const hasPurchasedCourse = useMemo(() => 
    purchasedCourseSet.has(String(currentCourseId).toLowerCase()) ||
    purchasedCourseSet.has(String(routeCourseKey).toLowerCase()), [purchasedCourseSet, currentCourseId, routeCourseKey]);
  const allVisibleAssignments = isTeacher ? teacherAssignments : studentAssignments;
  const currentCourseAccessKeys = useMemo(() => {
    return getCourseAccessKeys(currentCourse);
  }, [currentCourse]);

  const visibleAssignments = useMemo(() => allVisibleAssignments.filter((assignment) => {
    const key = String(assignment.courseKey || '').toLowerCase();
    return (
      currentCourseAccessKeys.includes(key) ||
      key === String(currentCourseId).toLowerCase() ||
      key === String(routeCourseKey).toLowerCase()
    );
  }), [allVisibleAssignments, currentCourseAccessKeys, currentCourseId, routeCourseKey]);
  const currentLessonAssignments = useMemo(() => currentLesson
    ? visibleAssignments.filter((assignment) => assignment.lessonTitle === currentLesson.title)
    : [], [currentLesson, visibleAssignments]);
  const hasAssignedLesson = !isTeacher && currentLessonAssignments.length > 0;
  const hasLessonAccess = hasPurchasedCourse || hasAssignedLesson || isTeacher;
  const completedLessonCount = useMemo(() => lessons.filter((lesson) => isLessonComplete(lesson, lessonProgressMap)).length, [lessons, lessonProgressMap]);
  const lessonProgress = useMemo(() => lessons.length ? Math.round((completedLessonCount / lessons.length) * 100) : 0, [lessons.length, completedLessonCount]);
  const isCurrentLessonCompleted = useMemo(() => currentLesson ? isLessonComplete(currentLesson, lessonProgressMap) : false, [currentLesson, lessonProgressMap]);
  // Học viên học theo lộ trình: xong bài này mới mở bài kế tiếp. Giảng viên và
  // bài được giao riêng thì không bị khóa.
  const lessonPath = useMemo(() => {
    const path = getLessonPath(lessons, lessonProgressMap);
    if (isTeacher || !hasPurchasedCourse || progressCourseId !== currentCourse?.id) {
      return { ...path, lockedIds: new Set() };
    }
    const assignedTitles = new Set(visibleAssignments.map((assignment) => assignment.lessonTitle));
    lessons.forEach((lesson) => {
      if (assignedTitles.has(lesson.title)) path.lockedIds.delete(lesson.id);
    });
    return path;
  }, [lessons, lessonProgressMap, isTeacher, hasPurchasedCourse, progressCourseId, currentCourse?.id, visibleAssignments]);
  const isCurrentLessonLocked = Boolean(currentLesson && lessonPath.lockedIds.has(currentLesson.id));
  // Câu luyện đọc không có gì để nộp nên không tính là bài tập phải làm.
  const currentLessonHasExercises = useMemo(
    () =>
      Boolean(currentLesson) &&
      buildLessonTabs(currentLesson).some((tab) => (tab.exercises || []).some((question) => question?.type !== 'reading')),
    [currentLesson]
  );
  const currentLessonCups = rewards?.lessons[currentLesson?.databaseId];
  const canFinishOnNext =
    !currentLessonHasExercises && (!currentLessonCups?.hasVideo || currentLessonCups.cups.includes('video'));
  const currentLessonStatusLabel = isCurrentLessonCompleted
    ? 'Đã xong'
    : currentLesson?.status === 'locked'
      ? 'Đang khóa'
      : 'Đang học';
  const nextLesson = useMemo(() => lessonIndex >= 0 ? lessons[lessonIndex + 1] : lessons[1], [lessonIndex, lessons]);
  // Vì sao chưa sang được bài kế tiếp (rỗng = sang được).
  const nextLessonBlocker = !nextLesson || !lessonPath.lockedIds.has(nextLesson.id)
    ? ''
    : lessonPath.current && lessonPath.current.id !== currentLesson?.id
      ? `Học xong bài "${lessonPath.current.title}" để mở bài tiếp theo.`
      : canFinishOnNext
        ? ''
        : currentLessonHasExercises
          ? 'Làm xong bài tập của bài này để mở bài tiếp theo.'
          : 'Xem đủ 90% video để mở bài tiếp theo.';
  const previousLesson = useMemo(() => (lessonIndex > 0 ? lessons[lessonIndex - 1] : null), [lessonIndex, lessons]);
  // Nhóm theo sectionIndex (ổn định) chứ không theo title (chuỗi có thể trùng
  // giữa 2 chương) — cần để tick "hoàn thành chương" không gộp nhầm 2 chương
  // trùng tên thành một.
  const sections = useMemo(() => {
    const map = new Map();
    lessons.forEach((lesson) => {
      const key = lesson.sectionIndex ?? lesson.sectionTitle ?? 'default';
      if (!map.has(key)) {
        map.set(key, {
          // id chương đi kèm để lưu được vị trí sau khi kéo thả.
          id: lesson.sectionId || '',
          title: lesson.sectionTitle || 'Nội dung khóa học',
          lessons: []
        });
      }
      map.get(key).lessons.push(lesson);
    });
    return Array.from(map.values()).map((section) => ({
      ...section,
      isComplete: section.lessons.length > 0 && section.lessons.every((lesson) => isLessonComplete(lesson, lessonProgressMap))
    }));
  }, [lessons, lessonProgressMap]);
  const isCourseCompleted = sections.length > 0 && sections.every((section) => section.isComplete);

  const [expandedSections, setExpandedSections] = useState({});
  const assignmentPagination = usePagination(visibleAssignments, {
    pageSize: 4,
    resetKey: `${currentCourseId}|${currentRole}|${visibleAssignments.length}`
  });

  // Vào từ "Làm bài trong phòng học" (#bai-tap-duoc-giao): danh sách chỉ dựng
  // xong sau khi tải bài giao, nên trình duyệt không tự cuộn tới được.
  const scrolledToAssignmentsRef = useRef(false);
  useEffect(() => {
    if (scrolledToAssignmentsRef.current || window.location.hash !== '#bai-tap-duoc-giao') return;
    if (loadingAssignments || !visibleAssignments.length) return;
    const target = document.getElementById('bai-tap-duoc-giao');
    if (target) {
      scrolledToAssignmentsRef.current = true;
      scrollIntoViewRespectingMotion(target, { block: 'start' });
    }
  }, [loadingAssignments, visibleAssignments.length]);

  useEffect(() => {
    setLessonQuestionStatus({ type: '', text: '' });
    setProgressError('');
  }, [currentLesson?.id]);

  useEffect(() => {
    const currentSectionIndex = lessons.find((l) => l.id === selectedLessonId)?.sectionIndex ?? 0;
    setExpandedSections((prev) => (prev[currentSectionIndex] ? prev : { ...prev, [currentSectionIndex]: true }));
  }, [selectedLessonId, lessons]);

  function handleAudioUpload(event) {
    const file = event.target.files?.[0];
    if (!file) return;

    const nextAudio = {
      name: file.name,
      url: URL.createObjectURL(file)
    };

    setAudioMap((previous) => {
      const existing = previous[lessonStorageId];
      if (existing?.url) {
        URL.revokeObjectURL(existing.url);
      }

      return {
        ...previous,
        [lessonStorageId]: nextAudio
      };
    });
  }

  async function readTeacherSourceFile(file) {
    if (file.type.startsWith('image/') || /\.(zip|docx?|pptx?)$/i.test(file.name)) {
      return defaultOcrText;
    }

    const rawText = await file.text();
    if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
      return extractPdfText(rawText) || defaultOcrText;
    }

    return normalizeSourceText(rawText) || defaultOcrText;
  }

  async function handleTeacherSourceFile(file) {
    if (!file) return;

    const sourceUrl = URL.createObjectURL(file);
    const sourceName = file.name;
    setOcrStatus('processing');
    setTeacherSaveStatus({ type: '', text: '' });
    setTeacherSource({ type: 'file', name: sourceName, url: sourceUrl });
    setTeacherDraft((previous) => ({
      ...previous,
      title: previous.title === 'Bài tập từ tài liệu' ? `Bài tập từ ${sourceName.replace(/\.[^.]+$/, '')}` : previous.title,
      attachmentName: sourceName,
      attachmentUrl: sourceUrl
    }));
    setFileMap((previous) => {
      const existing = previous[lessonStorageId];
      if (existing?.url) {
        URL.revokeObjectURL(existing.url);
      }

      return {
        ...previous,
        [lessonStorageId]: {
          name: sourceName,
          url: sourceUrl
        }
      };
    });

    try {
      const nextText = await readTeacherSourceFile(file);
      setOcrText(nextText);
      setGeneratedExercises(buildOcrExercises(nextText, sourceName));
      setOcrStatus('ready');
    } catch {
      setOcrText(defaultOcrText);
      setGeneratedExercises(buildOcrExercises(defaultOcrText, sourceName));
      setOcrStatus('error');
    }
  }

  function handleTeacherDrop(event) {
    event.preventDefault();
    const file = event.dataTransfer.files?.[0];
    void handleTeacherSourceFile(file);
  }

  function handleDriveImport() {
    const trimmedLink = driveLink.trim();
    if (!trimmedLink) {
      setOcrStatus('error');
      setTeacherSaveStatus({ type: 'error', text: 'Hãy dán link Drive hoặc URL tài liệu trước khi đọc.' });
      return;
    }

    const sourceName = 'Tài liệu Drive';
    const nextText = `${defaultOcrText}\nSource = ${trimmedLink}`;
    setTeacherSource({ type: 'drive', name: sourceName, url: trimmedLink });
    setTeacherDraft((previous) => ({
      ...previous,
      attachmentName: sourceName,
      attachmentUrl: trimmedLink
    }));
    setOcrText(nextText);
    setGeneratedExercises(buildOcrExercises(nextText, sourceName));
    setOcrStatus('ready');
    setTeacherSaveStatus({ type: '', text: '' });
  }

  async function regenerateExercisesFromOcr() {
    // Sinh lại là ghi đè: mọi câu hỏi, đáp án và lựa chọn đúng mà giảng viên đã
    // sửa tay đều mất. Hỏi trước khi có gì để mất.
    if (
      generatedExercises.length &&
      !await confirmDialog(
        `Sinh lại sẽ dựng ${generatedExercises.length} câu hỏi mới từ nội dung tài liệu và xóa mọi chỉnh sửa tay hiện có. Tiếp tục?`
      )
    ) {
      return;
    }

    const nextText = normalizeSourceText(ocrText) || defaultOcrText;
    setOcrText(nextText);
    setGeneratedExercises(buildOcrExercises(nextText, teacherSource.name || 'tài liệu'));
    setOcrStatus('ready');
  }

  function updateGeneratedExercise(index, patch) {
    setGeneratedExercises((previous) =>
      previous.map((question, questionIndex) => (questionIndex === index ? { ...question, ...patch } : question))
    );
  }

  function updateGeneratedOption(questionIndex, optionIndex, value) {
    setGeneratedExercises((previous) =>
      previous.map((question, index) => {
        if (index !== questionIndex) return question;

        const previousOption = question.options[optionIndex];
        const nextOptions = question.options.map((option, currentIndex) => (currentIndex === optionIndex ? value : option));
        return {
          ...question,
          options: nextOptions,
          correctAnswer: question.correctAnswer === previousOption ? value : question.correctAnswer
        };
      })
    );
  }

  async function saveAssignmentToSupabase() {
    if (!currentLesson) {
      setTeacherSaveStatus({ type: 'error', text: 'Khóa học này chưa có bài học để giao.' });
      return;
    }

    const selectedQuestions = generatedExercises
      .filter((question) => question.enabled)
      .map((question) => ({
        prompt: question.prompt,
        options: question.options.filter(Boolean),
        correctAnswer: question.correctAnswer,
        explanation: question.explanation
      }))
      .filter((question) => question.prompt && question.options.length >= 2 && question.correctAnswer);

    setTeacherSaveStatus({ type: '', text: '' });

    if (!auth.user?.id) {
      setTeacherSaveStatus({ type: 'error', text: 'Thiếu tài khoản giáo viên để giao bài.' });
      return;
    }

    if (!selectedQuestions.length) {
      setTeacherSaveStatus({ type: 'error', text: 'Hãy bật ít nhất một câu hỏi và chọn đáp án đúng trước khi giao bài.' });
      return;
    }

    const parsed = parseRecipients(teacherDraft.recipientsText);
    const recipients = parsed.filter(isEmailLike);
    const rejected = parsed.filter((email) => !isEmailLike(email));

    if (teacherDraft.assignmentScope === 'selected_students' && !recipients.length) {
      setTeacherSaveStatus({ type: 'error', text: 'Hãy nhập ít nhất một email học sinh để giao theo danh sách chọn.' });
      return;
    }

    // Dòng gõ sai trước đây vẫn được gửi đi như một người nhận, nên học sinh đó
    // không bao giờ thấy bài mà giảng viên vẫn tưởng đã giao xong.
    if (teacherDraft.assignmentScope === 'selected_students' && rejected.length) {
      setTeacherSaveStatus({
        type: 'error',
        text: `Chưa giao được: ${rejected.length} dòng không phải email (${rejected.slice(0, 3).join(', ')}${rejected.length > 3 ? '…' : ''}). Hãy sửa rồi giao lại.`
      });
      return;
    }

    const firstQuestion = selectedQuestions[0];
    setTeacherSaving(true);

    try {
      const createdId = await createAssignment({
        teacherId: auth.user.id,
        accessToken: auth.session?.access_token,
        assignment: {
          courseKey: teacherDraft.courseKey,
          courseTitle: teacherDraft.courseTitle,
          lessonTitle: currentLesson.title,
          title: teacherDraft.title || `${currentLesson.title} - bài tập từ tài liệu`,
          description: teacherDraft.description,
          assignmentScope: teacherDraft.assignmentScope,
          audioName: audioMap[lessonStorageId]?.name || '',
          audioUrl: audioMap[lessonStorageId]?.url || '',
          attachmentName: teacherDraft.attachmentName || fileMap[lessonStorageId]?.name || teacherSource.name || '',
          attachmentUrl: teacherDraft.attachmentUrl || fileMap[lessonStorageId]?.url || teacherSource.url || '',
          exerciseConfig: {
            type: 'mcq',
            lessonPosition: String(Math.max(lessonIndex + 1, 1)),
            prompt: firstQuestion.prompt,
            options: firstQuestion.options,
            correctAnswer: firstQuestion.correctAnswer,
            explanation: firstQuestion.explanation,
            generatedQuestions: selectedQuestions,
            source: {
              type: teacherSource.type,
              name: teacherSource.name,
              url: teacherSource.url,
              ocrText: normalizeSourceText(ocrText)
            }
          }
        },
        recipients
      });

      // Hiện thông báo thành công ngay khi server trả về id
      setTeacherSaveStatus({
        type: 'success',
        text:
          teacherDraft.assignmentScope === 'course_buyers'
            ? 'Giao bài thành công. Đã giao bài cho học viên đã mua khóa.'
            : `Giao bài thành công. Đã giao bài cho ${recipients.length} học sinh được chọn.`
      });

      // Load lại danh sách giao bài ở background; lỗi ở bước này không ghi đè thông báo thành công
      void getAssignmentsForTeacher(auth.user.id)
        .then((nextTeacherAssignments) => {
          setTeacherAssignments(nextTeacherAssignments);
        })
        .catch((err) => {
          console.warn('Không thể load lại danh sách giao bài:', err?.message || err);
        });
    } catch (submissionError) {
      setTeacherSaveStatus({
        type: 'error',
        text: toFriendlyError(submissionError, 'Chưa thể giao bài. Vui lòng kiểm tra kết nối mạng rồi thử lại.')
      });
    } finally {
      setTeacherSaving(false);
    }
  }

  // Lưu cả cấu trúc tab của chủ đề. `exercises` phẳng vẫn được ghi kèm để phần
  // đếm câu hỏi và các bản đọc cũ không phải đổi theo.
  async function handleSaveLessonTabs(nextTabs) {
    if (!currentLesson) {
      setLessonQuestionStatus({ type: 'error', text: 'Chưa chọn chủ đề để lưu tab.' });
      return;
    }

    setLessonQuestionSaving(true);
    setLessonQuestionStatus({ type: '', text: '' });

    const flattenedExercises = flattenLessonTabExercises(nextTabs);
    const videoUrl = getVideoTab(nextTabs)?.videoUrl || currentLesson.videoUrl || '';

    try {
      await saveLessonTabsToSupabase({
        lessonId: currentLesson.databaseId || currentLesson.id,
        tabs: nextTabs,
        questions: flattenedExercises,
        videoUrl,
        accessToken: auth.session?.access_token
      });

      const updateLessonTabs = (lesson) => {
        const isCurrentLesson =
          lesson.id === currentLesson.id ||
          lesson.databaseId === currentLesson.databaseId ||
          lesson.id === currentLesson.databaseId;

        if (!isCurrentLesson) {
          return lesson;
        }

        return {
          ...lesson,
          tabs: nextTabs,
          videoUrl,
          exercises: flattenedExercises,
          questionCount: flattenedExercises.length
        };
      };

      setLessons((previous) => previous.map(updateLessonTabs));
      setCurrentCourse((previous) => {
        if (!previous?.sections?.length) {
          return previous;
        }

        return {
          ...previous,
          sections: previous.sections.map((section) => ({
            ...section,
            lessons: (section.lessons || []).map(updateLessonTabs)
          }))
        };
      });

      const exerciseTabCount = getExerciseTabs(nextTabs).length;
      setLessonQuestionStatus({
        type: 'success',
        text: `Đã lưu ${exerciseTabCount} tab bài tập (${flattenedExercises.length} câu).`
      });
    } catch (error) {
      setLessonQuestionStatus({
        type: 'error',
        text: toFriendlyError(error, 'Chưa lưu được các tab bài tập. Vui lòng thử lại.')
      });
    } finally {
      setLessonQuestionSaving(false);
    }
  }

  /**
   * Kéo thả xong một bài trong sidebar phòng học.
   *
   * Cập nhật lạc quan trước cho tay kéo không bị khựng, rồi mới gọi API. Server
   * mới là nơi quyết định quyền (giảng viên chỉ sắp xếp khóa mình phụ trách),
   * nên khi nó từ chối thì đưa danh sách về đúng trạng thái cũ thay vì để màn
   * hình hiện một thứ tự mà DB không có.
   */
  async function handleReorderLessonsInRoom(nextSections) {
    if (!canManageCurrentCourse) {
      return;
    }

    const moves = [];
    for (const section of nextSections) {
      const chapterId = section?.id || '';
      (section?.lessons || []).forEach((lesson, index) => {
        const lessonId = lesson?.databaseId || lesson?.id || '';
        moves.push({ lessonId, chapterId, position: index + 1 });
      });
    }

    // Khóa chưa đồng bộ Supabase thì bài/chương không có id thật để lưu.
    if (moves.some((move) => !move.lessonId || !move.chapterId)) {
      setReorderStatus({
        type: 'error',
        text: 'Khóa này chưa được lưu lên hệ thống nên chưa đổi được thứ tự bài. Hãy lưu khóa trong bảng giảng viên trước.'
      });
      return;
    }

    const previousLessons = lessons;
    const reordered = nextSections.flatMap((section, sectionIndex) =>
      (section.lessons || []).map((lesson, index) => ({
        ...lesson,
        sectionIndex,
        sectionId: section.id || lesson.sectionId || '',
        sectionTitle: section.title || lesson.sectionTitle,
        chapterId: section.id || lesson.chapterId || '',
        position: index + 1
      }))
    );

    setLessons(reordered);
    setReorderStatus({ type: '', text: '' });

    try {
      await reorderCourseLessons({ moves, accessToken: auth.session?.access_token });
      setReorderStatus({ type: 'success', text: 'Đã lưu thứ tự bài học.' });
    } catch (error) {
      setLessons(previousLessons);
      setReorderStatus({
        type: 'error',
        text: toFriendlyError(error, 'Chưa lưu được thứ tự bài học nên đã trả về như cũ.')
      });
    }
  }

  /**
   * Kéo đổi thứ tự chương trong sidebar phòng học.
   *
   * `sections` được suy ra từ mảng `lessons` phẳng (nhóm theo sectionIndex), nên
   * đổi thứ tự chương = phát lại sectionIndex cho từng bài theo thứ tự chương
   * mới. Cũng cập nhật lạc quan rồi hoàn tác nếu server từ chối.
   */
  async function handleReorderSectionsInRoom(nextSections) {
    if (!canManageCurrentCourse) {
      return;
    }

    const moves = nextSections.map((section, index) => ({
      chapterId: section?.id || '',
      position: index + 1
    }));

    if (moves.some((move) => !move.chapterId)) {
      setReorderStatus({
        type: 'error',
        text: 'Khóa này chưa được lưu lên hệ thống nên chưa đổi được thứ tự chương. Hãy lưu khóa trong bảng giảng viên trước.'
      });
      return;
    }

    const previousLessons = lessons;
    const previousExpanded = expandedSections;
    const reordered = nextSections.flatMap((section, sectionIndex) =>
      (section.lessons || []).map((lesson) => ({
        ...lesson,
        sectionIndex,
        sectionId: section.id || lesson.sectionId || '',
        sectionTitle: section.title || lesson.sectionTitle
      }))
    );

    // Trạng thái mở/đóng đánh theo vị trí chương, nên nếu không dời theo thì kéo
    // xong chương đang mở sẽ tự sập và một chương khác bung ra.
    const remappedExpanded = {};
    nextSections.forEach((section, newIndex) => {
      const oldIndex = sections.findIndex((current) => current.id === section.id);
      if (oldIndex >= 0 && previousExpanded[oldIndex] !== undefined) {
        remappedExpanded[newIndex] = previousExpanded[oldIndex];
      }
    });

    setLessons(reordered);
    setExpandedSections(remappedExpanded);
    setReorderStatus({ type: '', text: '' });

    try {
      await reorderCourseChapters({ moves, accessToken: auth.session?.access_token });
      setReorderStatus({ type: 'success', text: 'Đã lưu thứ tự chương.' });
    } catch (error) {
      setLessons(previousLessons);
      setExpandedSections(previousExpanded);
      setReorderStatus({
        type: 'error',
        text: toFriendlyError(error, 'Chưa lưu được thứ tự chương nên đã trả về như cũ.')
      });
    }
  }

  async function handleMarkLessonComplete(result, lesson = currentLesson) {
    if (!lesson) {
      return false;
    }

    setProgressSaving(true);
    setProgressError('');
    setUnsavedProgress(null);
    try {
      const savedProgress = await saveLessonProgress({
        studentId: auth.user?.id,
        studentEmail: auth.user?.email,
        courseKey: currentCourseId,
        lesson,
        completed: true,
        score: result?.score,
        maxScore: result?.maxScore
      });

      setLessonProgressMap((previous) => ({
        ...previous,
        [lesson.id]: savedProgress
      }));
      // Nộp lại bài tập chỉ cập nhật điểm/sao — không ghi thêm log hoàn thành.
      if (auth.user?.id && !isLessonComplete(lesson, lessonProgressMap)) {
        void logActivity(auth.user.id, 'complete_lesson', lesson.id, lesson.title, {
          courseKey: currentCourseId
        });
      }
      return true;
    } catch (error) {
      // Trước đây lưu hỏng là im lặng: học viên tưởng đã xong, tải lại thì mất tiến độ.
      console.warn('[handleMarkLessonComplete]', error?.message || error);
      setProgressError('Chưa lưu được tiến độ bài học. Kiểm tra kết nối mạng rồi bấm lưu lại.');
      setUnsavedProgress({ lesson, result });
      return false;
    } finally {
      setProgressSaving(false);
    }
  }

  // Bài có bài tập thì hoàn thành khi làm xong bài tập. Bài chỉ có video/bài đọc
  // thì hoàn thành khi đủ giờ xem; bài không đo được giờ xem thì khi học viên
  // chuyển sang bài tiếp theo.
  function completeLessonWithoutExercises() {
    if (currentLesson && !isCurrentLessonCompleted && !currentLessonHasExercises) {
      void handleMarkLessonComplete();
    }
  }

  async function handleNextLessonClick() {
    // Lưu xong mới chuyển, không thì bài kế tiếp vẫn còn khóa lúc vừa mở.
    if (!isCurrentLessonCompleted && canFinishOnNext && !(await handleMarkLessonComplete())) return;
    handleGoToNextLesson();
  }

  // Học viên nộp bài luyện của bài học → lưu điểm (cho sao) và đánh dấu hoàn thành.
  //
  // Một chủ đề có nhiều tab bài tập, mỗi tab nộp riêng. Điểm phải là TỔNG của
  // các tab đã nộp: trước đây tab nộp sau ghi đè tab nộp trước, nên làm đúng
  // hết tab 1 rồi sai một câu ở tab 2 là tụt từ 3 sao xuống 1 sao.
  function handleLessonExercisesSubmitted(result) {
    const lessonKey = currentLesson?.id || '';
    const submittedTabs = {
      ...(lessonTabScoresRef.current[lessonKey] || {}),
      [result?.tabId || 'default']: {
        score: Number(result?.score) || 0,
        maxScore: Number(result?.maxScore) || 0
      }
    };
    lessonTabScoresRef.current[lessonKey] = submittedTabs;

    const total = Object.values(submittedTabs).reduce(
      (sum, tabResult) => ({
        score: sum.score + tabResult.score,
        maxScore: sum.maxScore + tabResult.maxScore
      }),
      { score: 0, maxScore: 0 }
    );

    void handleMarkLessonComplete(total);

    if (rewards && currentLesson?.databaseId) {
      void sendExerciseForCups({
        lessonId: currentLesson.databaseId,
        tabId: result?.tabId || '',
        answers: result?.answers || {}
      });
    }
  }

  async function handleSubmitAssignment(assignment, answers, result) {
    setAssignmentSavingId(assignment.id);
    setAssignmentErrors((previous) => ({ ...previous, [assignment.id]: '' }));
    try {
      const savedAttempt = await saveAssignmentAttempt({
        assignmentId: assignment.id,
        studentId: auth.user?.id,
        studentEmail: auth.user?.email,
        answers,
        score: result.score,
        maxScore: result.maxScore
      });

      setAssignmentAttempts((previous) => ({
        ...previous,
        [assignment.id]: savedAttempt
      }));

      if (auth.user?.id) {
        void logActivity(auth.user.id, 'complete_exercise', assignment.id, assignment.title, {
          score: result.score,
          maxScore: result.maxScore,
          courseKey: currentCourseId
        });
      }

      // Bài giao gắn với một bài học cụ thể: chỉ tính hoàn thành cho đúng bài
      // đó, không ghi điểm sang bài đang mở nếu là bài khác.
      if (currentLesson && assignment.lessonTitle === currentLesson.title) {
        await handleMarkLessonComplete(result);
      }
    } catch (error) {
      console.warn('[handleSubmitAssignment]', error?.message || error);
      setAssignmentErrors((previous) => ({
        ...previous,
        [assignment.id]: 'Chưa nộp được bài. Kiểm tra kết nối mạng rồi bấm nộp lại — câu trả lời vẫn được giữ nguyên.'
      }));
    } finally {
      setAssignmentSavingId('');
    }
  }

  const handleSelectStudyCourse = useCallback((event) => {
    const nextCourseKey = event.target.value;
    if (!nextCourseKey || nextCourseKey === currentCourseId) {
      return;
    }

    navigate(`/learn/${nextCourseKey}`);
  }, [currentCourseId, navigate]);

  const handleSelectLesson = useCallback((nextLessonId) => {
    const nextSelectedLesson = lessons.find((lesson) => lesson.id === nextLessonId);
    if (auth.user?.id && nextSelectedLesson) {
      void logActivity(auth.user.id, 'view_lesson', nextLessonId, nextSelectedLesson.title, {
        courseKey: currentCourseId
      });
    }
    setShowStrokePractice(false);
    setSelectedLessonId(nextLessonId);
    navigate(`/learn/${currentCourseId}/${nextLessonId}`);
    if (typeof window !== 'undefined' && window.matchMedia?.('(max-width: 900px)').matches) {
      requestAnimationFrame(() => learningStageRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    }
  }, [auth.user?.id, currentCourseId, lessons, navigate]);

  const handleGoToNextLesson = useCallback(() => {
    if (nextLesson) {
      handleSelectLesson(nextLesson.id);
    }
  }, [handleSelectLesson, nextLesson]);

  const handleGoToPreviousLesson = useCallback(() => {
    if (previousLesson) {
      handleSelectLesson(previousLesson.id);
    }
  }, [handleSelectLesson, previousLesson]);

  const showBlockingLoading = loadingCourse && !currentCourse;

  if (!auth.ready || showBlockingLoading) {
    return <LearningEmptyState role={currentRole} loading />;
  }

  if (!currentCourse) {
    return <LearningEmptyState role={currentRole} loading={false} />;
  }

  if (!lessons.length || !currentLesson) {
    const dashboardPath = getDashboardPathForRole(currentRole);
    const dashboardLabel =
      currentRole === 'admin' ? 'Mở bảng quản trị' : isTeacher ? 'Mở bảng giảng viên' : 'Mở bảng học viên';
    const emptyTitle =
      currentRole === 'student'
        ? 'Khóa học này đã có trong hệ thống nhưng chưa có bài học nào được xuất bản.'
        : 'Khóa học này chưa có bài học nào được xuất bản.';
    const emptyDescription =
      currentRole === 'student'
        ? 'Học viên chỉ nhận được học liệu khi đã mua khóa học hoặc được giảng viên cấp quyền trực tiếp.'
        : 'Bạn vẫn có thể mở bảng điều khiển để tạo bài học đầu tiên, gắn video và giao bài tập cho học viên.';
    const roleLabel = currentRole === 'teacher' ? 'Giáo viên' : currentRole === 'admin' ? 'Quản trị viên' : 'Học sinh';

    return (
      <div className="page learning-page">
        <section className="learning-empty-screen">
          <div className="learning-empty-screen__copy">
            <span className="eyebrow">{currentRole === 'student' ? 'Phòng học đang chờ bài học' : 'Phòng học quản lý'}</span>
            <h1>{currentCourse.title}</h1>
            <p>
              {emptyTitle} {emptyDescription}
            </p>
            <div className="learning-empty-screen__actions">
              <Link className="button" to="/courses">
                Xem danh mục khóa học
              </Link>
              <Link className="button-ghost" to={dashboardPath}>
                {dashboardLabel}
              </Link>
            </div>
          </div>

          <div className="learning-empty-screen__panel">
            <article>
              <span>Khóa học</span>
              <strong>1</strong>
            </article>
            <article>
              <span>Bài học</span>
              <strong>0</strong>
            </article>
            <article>
              <span>Vai trò</span>
              <strong>{roleLabel}</strong>
            </article>
          </div>
        </section>
      </div>
    );
  }

  const lessonAudio = audioMap[lessonStorageId];
  const lessonFile = fileMap[lessonStorageId];
  const selectedGeneratedExercises = generatedExercises.filter((question) => question.enabled);
  const assignableExercises = selectedGeneratedExercises.filter(isAssignableQuestion);
  const isSelectedStudentsScope = teacherDraft.assignmentScope === 'selected_students';
  const parsedRecipients = parseRecipients(teacherDraft.recipientsText);
  const validRecipients = parsedRecipients.filter(isEmailLike);
  const invalidRecipients = parsedRecipients.filter((email) => !isEmailLike(email));

  // Giao bài là hành động gửi ra ngoài cho học sinh và không rút lại được, nên
  // liệt kê trước những gì còn thiếu thay vì để giảng viên bấm rồi mới nhận lỗi.
  const assignmentBlockers = [
    !auth.user?.id ? 'Đăng nhập lại bằng tài khoản giảng viên.' : '',
    !selectedGeneratedExercises.length ? 'Bật ít nhất 1 câu hỏi ở cột "Bài tập được tạo".' : '',
    selectedGeneratedExercises.length && !assignableExercises.length
      ? 'Câu đang bật còn thiếu nội dung, 2 đáp án hoặc đáp án đúng.'
      : '',
    isSelectedStudentsScope && !validRecipients.length ? 'Nhập ít nhất 1 email học sinh.' : '',
    isSelectedStudentsScope && invalidRecipients.length
      ? `Sửa ${invalidRecipients.length} dòng chưa phải email: ${invalidRecipients.slice(0, 3).join(', ')}${invalidRecipients.length > 3 ? '…' : ''}`
      : ''
  ].filter(Boolean);
  const canSubmitAssignment = !assignmentBlockers.length;
  const assignmentAudienceLabel = isSelectedStudentsScope
    ? `${validRecipients.length} học sinh được chọn`
    : `học viên đã mua "${teacherDraft.courseTitle}"`;

  return (
    <div className="page learning-page">
      <section className="learning-shell">
        <aside className="lesson-sidebar">
          <div className="sidebar-head">
            <span className="eyebrow">Phòng học</span>
            {studyCourseOptions.length > 1 ? (
              <select 
                className="sidebar-course-select" 
                value={currentCourseId} 
                onChange={handleSelectStudyCourse}
                style={SELECT_COURSE_STYLE}
              >
                {studyCourseOptions.map((course) => {
                  const courseKey = getCourseRouteKey(course);
                  return (
                    <option key={courseKey} value={courseKey}>
                      {course.title}
                    </option>
                  );
                })}
              </select>
            ) : (
              <h2>{currentCourse.title}</h2>
            )}
            <p>{completedLessonCount}/{lessons.length} bài đã hoàn thành</p>
          </div>

          <div className={`lesson-sidebar__progress ${isCourseCompleted ? 'is-complete' : ''}`}>
            <div>
              <strong>Tiến độ</strong>
              <span>{lessonProgress}%</span>
            </div>
            <div className="meter">
              <span style={{ width: `${lessonProgress}%` }} />
            </div>
          </div>

          {isCourseCompleted ? (
            <div className="lesson-sidebar__completed-banner">
              <span className="lesson-sidebar__completed-banner-icon" aria-hidden="true">🎉</span>
              <div className="lesson-sidebar__completed-banner-copy">
                <strong>Đã hoàn thành khóa học!</strong>
                <span>Bạn đã hoàn thành cả {sections.length} chương.</span>
              </div>
            </div>
          ) : null}

          {/* Luyện nét chữ Hán: chức năng riêng, ghim đầu danh sách của khóa HSK
              nên không nằm trong cấu trúc chương/bài đã import. */}
          {isHskCourse(currentCourse) ? (
            <button
              type="button"
              className={`stroke-pinned-entry ${showStrokePractice ? 'is-active' : ''}`}
              onClick={() => setShowStrokePractice(true)}
            >
              <span className="stroke-pinned-entry__icon" aria-hidden="true">✍</span>
              <span className="stroke-pinned-entry__copy">
                <strong>Luyện nét chữ Hán</strong>
                <span>{CHINESE_STROKES.length} nét · bảng nét và bài luyện</span>
              </span>
            </button>
          ) : null}

          <CourseLessonList
            variant="sidebar"
            sections={sections}
            progressMap={lessonProgressMap}
            cupMap={rewards?.lessons}
            selectedLessonId={selectedLessonId}
            onSelectLesson={handleSelectLesson}
            lockedLessonIds={lessonPath.lockedIds}
            expandedSections={expandedSections}
            onToggleSection={(sectionIndex) =>
              setExpandedSections((prev) => ({
                ...prev,
                [sectionIndex]: !(prev[sectionIndex] ?? sectionIndex === 0)
              }))
            }
            emptyMessage="Chương này chưa có bài học nào."
            // Kéo thả chỉ mở khi người quản lý khóa này BẬT chế độ sửa. Học viên
            // và giảng viên khóa khác không bao giờ nhận props này; server vẫn
            // kiểm lại quyền một lần nữa khi lưu.
            editable={canManageCurrentCourse && roomEditMode}
            onReorderLessons={handleReorderLessonsInRoom}
            onReorderSections={handleReorderSectionsInRoom}
          />

          {canManageCurrentCourse && roomEditMode && reorderStatus.text ? (
            <p
              role={reorderStatus.type === 'error' ? 'alert' : 'status'}
              className={`auth-message ${
                reorderStatus.type === 'error' ? 'auth-message--error' : 'auth-message--success'
              }`}
            >
              {reorderStatus.text}
            </p>
          ) : null}
        </aside>

        <div className="learning-stage" ref={learningStageRef}>
          {showStrokePractice ? (
            <StrokePractice />
          ) : hasLessonAccess && isCurrentLessonLocked ? (
            <section className="content-card content-card--enterprise lesson-lock">
              <span className="eyebrow">Chưa tới lượt</span>
              <h2>{currentLesson.title}</h2>
              <p>Khóa học đi theo lộ trình. Học xong bài "{lessonPath.current?.title}" và các bài kế tiếp để mở bài này.</p>
              <div className="lesson-lock__actions">
                <button type="button" className="button" onClick={() => handleSelectLesson(lessonPath.current.id)}>
                  Học tiếp bài đang dở
                </button>
              </div>
            </section>
          ) : hasLessonAccess ? (
            <>
              <div className="learning-lesson-title-row">
                <h1>{currentLesson.title}</h1>
                {getDisplayLessonNote(currentLesson.note) ? <p>{getDisplayLessonNote(currentLesson.note)}</p> : null}
                
                {canManageCurrentCourse && (
                  <div style={PILL_ROW_STYLE}>
                    <span className="pill" style={{ opacity: currentLesson.videoUrl ? 1 : 0.5 }}>{currentLesson.videoUrl ? '✓ Video' : '✕ Video'}</span>
                    <span className="pill" style={{ opacity: lessonAudio ? 1 : 0.5 }}>{lessonAudio ? '✓ Audio' : '✕ Audio'}</span>
                    <span className="pill" style={{ opacity: lessonFile ? 1 : 0.5 }}>{lessonFile ? '✓ Tài liệu' : '✕ Tài liệu'}</span>
                    <span className="pill">{currentLessonExercises.length} Câu video</span>
                    <span className="pill">{visibleAssignments.length} Bài tập đã giao</span>
                    
                    <div style={TOOLBAR_STYLE}>
                      {/* Đường vào sửa nằm ngay trên bài đang mở, không phải đi
                          vòng qua bảng điều khiển. Chỉ người quản lý được khóa
                          này mới thấy — xem canManageCurrentCourse. */}
                      <button
                        type="button"
                        className={roomEditMode ? 'button' : 'button-ghost'}
                        style={SMALL_BUTTON_STYLE}
                        aria-pressed={roomEditMode}
                        onClick={() => setRoomEditMode((on) => !on)}
                      >
                        {roomEditMode ? '✓ Xong' : '✎ Sửa bài'}
                      </button>
                      {roomEditMode ? (
                      <>
                      <label className="button-ghost" style={UPLOAD_LABEL_STYLE}>
                        Tải PDF
                        <input
                          type="file"
                          accept=".pdf,.zip,.txt,.md,.doc,.docx,image/*"
                          style={HIDDEN_INPUT_STYLE}
                          onChange={(event) => void handleTeacherSourceFile(event.target.files?.[0])}
                        />
                      </label>
                      <a className="button" href="#teacher-assignment-studio" style={SMALL_BUTTON_STYLE}>
                        Giao bài
                      </a>
                      </>
                      ) : null}
                    </div>
                  </div>
                )}
              </div>

              <LessonRewards
                rewards={rewards}
                lessonId={currentLesson.databaseId}
                token={accessToken}
                onChange={applyRewards}
                submitError={unsentExercise ? 'Chưa ghi nhận được bài tập vừa làm.' : ''}
                onRetrySubmit={() => void sendExerciseForCups(unsentExercise)}
              />

              {/* Video và Bài tập là hai mục độc lập; bài tập trải ra theo tab con. */}
              <LessonTabbedContent
                lesson={currentLesson}
                courseId={currentCourse?.databaseId || ''}
                isTeacher={isTeacher}
                dashboardPath={getDashboardPathForRole(currentRole)}
                onExercisesSubmitted={handleLessonExercisesSubmitted}
                watch={
                  rewards?.lessons[currentLesson.databaseId]?.hasVideo
                    ? {
                        lessonId: currentLesson.databaseId,
                        token: accessToken,
                        hasCup: rewards.lessons[currentLesson.databaseId].cups.includes('video'),
                        onEarned: (summary) => {
                          applyRewards(summary);
                          completeLessonWithoutExercises();
                        }
                      }
                    : null
                }
              />

              {canManageCurrentCourse && roomEditMode ? (
                <LessonTabManager
                  lesson={currentLesson}
                  saving={lessonQuestionSaving}
                  status={lessonQuestionStatus}
                  onSave={handleSaveLessonTabs}
                />
              ) : null}

              {canManageCurrentCourse && roomEditMode ? (
                <details
                  id="teacher-assignment-studio"
                  className="content-card content-card--enterprise lesson-teacher-panel assignment-studio"
                  onToggle={(event) => setAssignmentStudioOpen(event.currentTarget.open)}
                >
                  <summary className="section-head assignment-studio__summary">
                    <div>
                      <span className="eyebrow">Giao bài cho học sinh</span>
                      <h2>Tạo bài tập bổ sung (từ PDF/Ảnh/Drive)</h2>
                    </div>
                    <div className="assignment-studio__summary-meta">
                      <span className="pill">{ocrStatusLabels[ocrStatus]}</span>
                      {/* Nhãn cũ luôn ghi "Mở rộng" kể cả khi panel đang mở. */}
                      <span className="assignment-studio__summary-toggle">
                        {assignmentStudioOpen ? 'Thu gọn ▲' : 'Mở rộng ▼'}
                      </span>
                    </div>
                  </summary>

                  <div className="assignment-studio__body">
                    {teacherSaveStatus.text ? (
                      <div
                        role={teacherSaveStatus.type === 'success' ? 'status' : 'alert'}
                        className={`auth-message ${teacherSaveStatus.type === 'success' ? 'auth-message--success' : ''}`}
                      >
                        {teacherSaveStatus.text}
                      </div>
                    ) : null}

                    <div className="assignment-studio__layout">
                      <div className="assignment-studio__panel">
                        <label
                          className="teacher-dropzone"
                          onDragOver={(event) => event.preventDefault()}
                          onDrop={handleTeacherDrop}
                        >
                          <input
                            type="file"
                            accept=".pdf,.zip,.txt,.md,.doc,.docx,image/*"
                            onChange={(event) => void handleTeacherSourceFile(event.target.files?.[0])}
                          />
                          <strong>Thả PDF, ảnh, ZIP hoặc worksheet vào đây</strong>
                          <span>{teacherSource.name ? `Nguồn hiện tại: ${teacherSource.name}` : 'Chưa có tài liệu'}</span>
                        </label>

                        <label className="auth-field auth-field--full">
                          <span>Link Drive / tài liệu</span>
                          <div className="teacher-drive-row">
                            <input
                              type="url"
                              value={driveLink}
                              onChange={(event) => setDriveLink(event.target.value)}
                              placeholder="Dán link Google Drive hoặc URL tài liệu"
                            />
                            <button type="button" className="button-ghost" onClick={handleDriveImport}>
                              Đọc Drive
                            </button>
                          </div>
                        </label>

                        <div className="ocr-pipeline">
                          {['Nhận tài liệu', 'Đọc nội dung', 'Sinh câu hỏi'].map((step, index) => (
                            <span
                              key={step}
                              className={
                                ocrStatus === 'ready' || (ocrStatus === 'processing' && index < 2)
                                  ? 'ocr-step is-active'
                                  : 'ocr-step'
                              }
                            >
                              {step}
                            </span>
                          ))}
                        </div>

                        <div className="assignment-studio__fields">
                          <label className="auth-field">
                            <span>Khóa học</span>
                            <select
                              value={teacherDraft.courseKey}
                              onChange={(event) => {
                                const nextCourse = teacherCourseOptions.find((course) => course.key === event.target.value) || teacherCourseOptions[0];
                                setTeacherDraft((previous) => ({
                                  ...previous,
                                  courseKey: nextCourse?.key || previous.courseKey,
                                  courseTitle: nextCourse?.title || previous.courseTitle
                                }));
                              }}
                            >
                              {teacherCourseOptions.map((course) => (
                                <option key={course.key} value={course.key}>
                                  {course.title}
                                </option>
                              ))}
                            </select>
                          </label>

                          <label className="auth-field">
                            <span>Tên bài giao</span>
                            <input
                              value={teacherDraft.title}
                              onChange={(event) => setTeacherDraft((previous) => ({ ...previous, title: event.target.value }))}
                              placeholder="Ví dụ: Bài tập phát âm tuần 1"
                            />
                          </label>

                          <label className="auth-field auth-field--full">
                            <span>Yêu cầu cho học sinh</span>
                            <textarea
                              rows="3"
                              value={teacherDraft.description}
                              onChange={(event) => setTeacherDraft((previous) => ({ ...previous, description: event.target.value }))}
                              placeholder="Nhập hướng dẫn ngắn trước khi học sinh làm bài"
                            />
                          </label>

                          <label className="auth-field">
                            <span>Phạm vi giao bài</span>
                            <select
                              value={teacherDraft.assignmentScope}
                              onChange={(event) =>
                                setTeacherDraft((previous) => ({
                                  ...previous,
                                  assignmentScope: event.target.value
                                }))
                              }
                            >
                              <option value="course_buyers">Học viên đã mua khóa</option>
                              <option value="selected_students">Email học sinh được chọn</option>
                            </select>
                          </label>

                          {isSelectedStudentsScope ? (
                            <label className="auth-field auth-field--full">
                              <span>Email học sinh</span>
                              <textarea
                                rows="3"
                                value={teacherDraft.recipientsText}
                                onChange={(event) =>
                                  setTeacherDraft((previous) => ({
                                    ...previous,
                                    recipientsText: event.target.value
                                  }))
                                }
                                placeholder="Mỗi dòng một email, hoặc phân tách bằng dấu phẩy"
                                aria-describedby="assignment-recipients-hint"
                              />
                              {/* Đếm ngay dưới ô nhập: dán 30 dòng thì không ai
                                  tự soi ra dòng nào gõ hỏng. */}
                              <small
                                id="assignment-recipients-hint"
                                className={`field-hint ${invalidRecipients.length ? 'field-hint--error' : ''}`}
                              >
                                {parsedRecipients.length
                                  ? `${validRecipients.length} email hợp lệ${
                                      invalidRecipients.length
                                        ? ` · ${invalidRecipients.length} dòng chưa phải email: ${invalidRecipients.slice(0, 3).join(', ')}${invalidRecipients.length > 3 ? '…' : ''}`
                                        : ''
                                    }`
                                  : 'Chưa có email nào.'}
                              </small>
                            </label>
                          ) : null}
                        </div>

                        <div className="assignment-studio__mini">
                          <strong>Audio nghe kèm</strong>
                          <p>{lessonAudio?.name || 'Có thể bỏ qua nếu bài này chỉ dùng PDF/Drive.'}</p>
                          <label className="upload-button">
                            Chọn audio
                            <input type="file" accept="audio/*" onChange={handleAudioUpload} />
                          </label>
                        </div>

                        <label className="auth-field auth-field--full">
                          <span>Nội dung đọc được từ tài liệu</span>
                          <textarea
                            rows="8"
                            value={ocrText}
                            onChange={(event) => setOcrText(event.target.value)}
                            placeholder="Nội dung đọc được từ tài liệu sẽ nằm ở đây. Giáo viên có thể sửa trước khi sinh bài tập."
                          />
                        </label>

                        <div className="assignment-studio__actions">
                          <button type="button" className="button-ghost" onClick={regenerateExercisesFromOcr}>
                            Sinh lại câu hỏi
                          </button>
                          <span className="pill">{formatAssignmentScope(teacherDraft.assignmentScope)}</span>
                        </div>
                      </div>

                      <div className="assignment-studio__panel">
                        <div className="assignment-studio__head">
                          <div>
                            <span className="eyebrow">Bài tập được tạo</span>
                            <h3>Chọn đáp án đúng trước khi giao</h3>
                          </div>
                          {/* Đếm theo số câu thực sự giao được, không theo số câu
                              đang bật — câu bật mà thiếu đáp án đúng vẫn bị bỏ
                              lúc gửi, đếm cả nó thì con số nói dối. */}
                          <span
                            className={`pill ${assignableExercises.length !== selectedGeneratedExercises.length ? 'pill--warning' : ''}`}
                          >
                            {assignableExercises.length}/{generatedExercises.length} câu giao được
                          </span>
                        </div>

                        <div className="ocr-question-list">
                          {!generatedExercises.length ? (
                            <p className="empty-state">
                              Chưa có câu hỏi nào. Thả tài liệu vào ô bên trái hoặc sửa nội dung tài liệu rồi bấm{' '}
                              <strong>Sinh lại câu hỏi</strong>.
                            </p>
                          ) : null}

                          {generatedExercises.map((question, questionIndex) => (
                            <article
                              key={question.id}
                              className={question.enabled ? 'ocr-question-card' : 'ocr-question-card is-disabled'}
                            >
                              <div className="ocr-question-card__head">
                                <label className="ocr-toggle">
                                  <input
                                    type="checkbox"
                                    checked={question.enabled}
                                    onChange={(event) => updateGeneratedExercise(questionIndex, { enabled: event.target.checked })}
                                  />
                                  <span>Giao câu {questionIndex + 1}</span>
                                </label>
                                {/* Câu đang bật nhưng còn thiếu đáp án đúng hoặc
                                    chưa đủ 2 lựa chọn sẽ bị bỏ lúc gửi — nói ngay
                                    ở đầu thẻ thay vì để mất im lặng. */}
                                <span
                                  className={`pill ${question.enabled && !isAssignableQuestion(question) ? 'pill--warning' : ''}`}
                                >
                                  {question.enabled && !isAssignableQuestion(question) ? 'Thiếu đáp án đúng' : 'Trắc nghiệm'}
                                </span>
                              </div>

                              <label className="auth-field auth-field--full">
                                <span>Câu hỏi</span>
                                <input
                                  type="text"
                                  value={question.prompt}
                                  onChange={(event) => updateGeneratedExercise(questionIndex, { prompt: event.target.value })}
                                />
                              </label>

                              <div className="ocr-options-grid">
                                {question.options.map((option, optionIndex) => (
                                  <label
                                    key={`${question.id}-${optionIndex}`}
                                    className={question.correctAnswer === option ? 'ocr-option is-correct' : 'ocr-option'}
                                  >
                                    <input
                                      type="radio"
                                      name={`ocr-correct-${question.id}`}
                                      checked={question.correctAnswer === option}
                                      onChange={() => updateGeneratedExercise(questionIndex, { correctAnswer: option })}
                                      aria-label={`Đặt đáp án ${optionIndex + 1} của câu ${questionIndex + 1} làm đáp án đúng`}
                                    />
                                    <span>Đáp án {optionIndex + 1}</span>
                                    <input
                                      type="text"
                                      value={option}
                                      onChange={(event) => updateGeneratedOption(questionIndex, optionIndex, event.target.value)}
                                      aria-label={`Nội dung đáp án ${optionIndex + 1} của câu ${questionIndex + 1}`}
                                    />
                                  </label>
                                ))}
                              </div>
                            </article>
                          ))}
                        </div>

                        {showTeacherStudentView ? (
                          <div className="student-view-preview">
                            <div className="section-head">
                              <div>
                                <span className="eyebrow">Xem như học viên</span>
                                <h3>Học sinh sẽ thấy bộ bài này</h3>
                              </div>
                              <span className="pill">{teacherDraft.courseTitle}</span>
                            </div>
                            <div className="generated-question-preview">
                              {selectedGeneratedExercises.map((question, index) => (
                                <article key={`${question.id}-preview`} className="generated-question-preview__item">
                                  <strong>Câu {index + 1}. <RichText text={question.prompt} /></strong>
                                  <div className="exercise-options">
                                    {question.options.filter(Boolean).map((option) => (
                                      <span key={option} className="answer-pill">
                                        {option}
                                      </span>
                                    ))}
                                  </div>
                                </article>
                              ))}
                            </div>
                          </div>
                        ) : null}

                        {/* Giao bài gửi ra ngoài cho học sinh và không rút lại
                            được: nêu rõ sẽ giao gì cho ai, hoặc còn thiếu gì,
                            ngay tại chỗ bấm — thay vì chỉ báo lỗi sau khi bấm. */}
                        {/* Không dùng role="status": nội dung đổi theo từng ký tự
                            gõ vào ô email nên sẽ đọc liên tục. Gắn vào nút bằng
                            aria-describedby để chỉ đọc khi focus tới nút. */}
                        <div
                          id="assignment-ready-summary"
                          className={`assignment-ready ${canSubmitAssignment ? 'is-ready' : 'is-blocked'}`}
                        >
                          {canSubmitAssignment ? (
                            <p className="assignment-ready__summary">
                              Sẵn sàng giao <strong>{assignableExercises.length} câu</strong> cho{' '}
                              <strong>{assignmentAudienceLabel}</strong>.
                            </p>
                          ) : (
                            <>
                              <p className="assignment-ready__summary">Còn thiếu trước khi giao bài:</p>
                              <ul className="assignment-ready__list">
                                {assignmentBlockers.map((blocker) => (
                                  <li key={blocker}>{blocker}</li>
                                ))}
                              </ul>
                            </>
                          )}
                        </div>

                        <div className="assignment-studio__actions">
                          <button
                            type="button"
                            className="button-ghost"
                            onClick={() => setShowTeacherStudentView((value) => !value)}
                          >
                            {showTeacherStudentView ? 'Ẩn bản xem của học viên' : 'Xem như học viên'}
                          </button>
                          <button
                            type="button"
                            className="button"
                            onClick={saveAssignmentToSupabase}
                            disabled={teacherSaving || !canSubmitAssignment}
                            aria-describedby="assignment-ready-summary"
                          >
                            {teacherSaving ? 'Đang giao bài...' : 'Giao bài cho học sinh'}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </details>
              ) : null}

              {!isTeacher ? (
                <section className="content-card content-card--enterprise lesson-action-strip">
                  <div>
                    <span className="eyebrow">Tiến độ</span>
                    <strong>{isCurrentLessonCompleted ? 'Bài học đã hoàn thành' : currentLessonStatusLabel}</strong>
                    <p>
                      {isCurrentLessonCompleted
                        ? 'Tiến độ đã được lưu cho tài khoản học viên này.'
                        : 'Học xong bài thì tiến độ tự động được lưu.'}
                    </p>
                    {nextLessonBlocker ? <p id="next-lesson-blocker">{nextLessonBlocker}</p> : null}
                    {progressError ? (
                      <p className="auth-message auth-message--error" role="alert">
                        {progressError}{' '}
                        {unsavedProgress ? (
                          <button
                            type="button"
                            className="button-ghost"
                            onClick={() => void handleMarkLessonComplete(unsavedProgress.result, unsavedProgress.lesson)}
                            disabled={progressSaving}
                          >
                            Lưu lại
                          </button>
                        ) : null}
                      </p>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className="button-ghost"
                    onClick={handleGoToPreviousLesson}
                    disabled={!previousLesson}
                  >
                    <span aria-hidden="true">←</span> Bài trước
                  </button>
                  <button
                    type="button"
                    className="button learning-next-button"
                    onClick={() => void handleNextLessonClick()}
                    disabled={!nextLesson || progressSaving || Boolean(nextLessonBlocker)}
                    aria-describedby={nextLessonBlocker ? 'next-lesson-blocker' : undefined}
                  >
                    Bài tiếp theo
                    <span aria-hidden="true">→</span>
                  </button>
                </section>
              ) : null}
            </>
          ) : (
            <section className="content-card content-card--enterprise lesson-lock">
              <span className="eyebrow">Chưa mở khóa</span>
              <h2>Bạn chưa có quyền học bài này.</h2>
              <p>Học viên chỉ nhận được học liệu khi đã mua khóa học hoặc được giảng viên cấp quyền trực tiếp.</p>
              <div className="lesson-lock__chips">
                <span className="pill">Cần mua khóa học</span>
                <span className="pill">Hoặc được giảng viên chọn</span>
              </div>
              {/* Trước đây màn này chỉ có chữ và chip: học viên được bảo phải mua
                  khóa nhưng không có chỗ nào bấm để mua, coi như cụt đường. */}
              <div className="lesson-lock__actions">
                {currentCourseId ? (
                  <Link className="button" to={`/courses/${currentCourseId}`}>
                    Xem và mua khóa học này
                  </Link>
                ) : null}
                <Link className={currentCourseId ? 'button-ghost' : 'button'} to="/courses">
                  Xem danh mục khóa học
                </Link>
              </div>
            </section>
          )}

          {/* Bài giảng viên giao riêng: bảng điều khiển học viên dẫn về đây
              ("Làm bài trong phòng học") nên học viên phải làm được ngay tại chỗ. */}
          {!isTeacher && !showStrokePractice && (loadingAssignments || visibleAssignments.length) ? (
            <section id="bai-tap-duoc-giao" className="content-card content-card--enterprise">
              <div className="section-head">
                <div>
                  <span className="eyebrow">Nhiệm vụ của tôi</span>
                  <h2>Bài tập được giao</h2>
                  <p>Bài giảng viên giao riêng cho bạn trong khóa này. Làm xong bấm "Nộp bài" để lưu điểm.</p>
                </div>
                <span className="pill">{loadingAssignments ? 'Đang tải' : `${visibleAssignments.length} bài`}</span>
              </div>

              {visibleAssignments.length ? (
                <>
                  <div className="assignment-list">
                    {assignmentPagination.pageItems.map((assignment) => (
                      <article key={assignment.id} className="assignment-card">
                        <div className="assignment-card__head">
                          <div>
                            <h3>{assignment.title}</h3>
                            {assignment.lessonTitle ? <p>Bài học: {assignment.lessonTitle}</p> : null}
                          </div>
                          {assignmentAttempts[assignment.id] ? (
                            <span className="pill">
                              Đã nộp · {assignmentAttempts[assignment.id].score}/{assignmentAttempts[assignment.id].maxScore}
                            </span>
                          ) : (
                            <span className="pill pill--warning">Chưa làm</span>
                          )}
                        </div>
                        {assignment.description ? (
                          <p className="assignment-card__description">{assignment.description}</p>
                        ) : null}
                        <StudentAssignmentPlayer
                          assignment={assignment}
                          attempt={assignmentAttempts[assignment.id]}
                          saving={assignmentSavingId === assignment.id}
                          error={assignmentErrors[assignment.id]}
                          onSubmit={handleSubmitAssignment}
                        />
                      </article>
                    ))}
                  </div>
                  <PaginationControls {...assignmentPagination} label="bài tập" />
                </>
              ) : (
                <p className="empty-state">Đang tải bài tập được giao...</p>
              )}
            </section>
          ) : null}
        </div>
      </section>
    </div>
  );
}
