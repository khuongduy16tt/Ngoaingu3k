import React, { useEffect, useMemo, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import { scrollIntoViewRespectingMotion } from '../lib/scrollMotion';
import { Link } from 'react-router-dom';
import { useAuth } from '../providers/AuthProvider';
import { getAssignmentsForStudent } from '../lib/assignmentService';
import {
  deleteAdminCourse,
  deleteAdminLesson,
  deleteAdminProfile,
  defaultRolePermissions,
  getAdminDashboardData,
  getUsersWithPurchaseInfo,
  approvePaymentOrder,
  revokePaymentOrder,
  saveAdminCourse,
  saveAdminLesson,
  saveAdminProfile,
  saveRolePermissions,
  transferCourseOwnership
} from '../lib/adminService';
import {
  dedupeCourseList,
  deleteCourseFromSupabase,
  getCourseCatalog,
  getMyCourses,
  getOwnedCourseIds,
  readTeacherManagedCourses,
  reconcileManagedCourses,
  setCourseStatusInSupabase,
  saveCourseToSupabase,
  writeTeacherManagedCourses
} from '../lib/courseService';
import { handleRemoteImageError, supabaseImageUrl } from '../lib/imageCdn';
import { ListeningAudio } from '../components/ListeningAudio';
import { AudioUploadField } from '../components/AudioUploadField';
import { ImageUploadField } from '../components/ImageUploadField';
import {
  DEFAULT_READING_PROMPT,
  LESSON_QUESTION_TYPES,
  formatLessonCorrectAnswer,
  formatReadingWordsText,
  getLessonQuestionTypeLabel,
  normalizeLessonQuestion,
  parseReadingWordsText
} from '../lib/lessonQuestions';
import { ReadingWordCards } from '../components/ReadingWordCards';
import {
  buildLessonTabs,
  countLessonTabQuestions,
  createExerciseTab,
  flattenLessonTabExercises,
  getExerciseTabs,
  getVideoTab,
  serializeLessonTabs
} from '../lib/lessonTabs';
import { usePageTitle } from '../hooks/usePageTitle';
import { getAllLessonProgress } from '../lib/progressService';
import { getExamAttemptsForStudent } from '../lib/examService';
import { buildStudentStats } from '../lib/studentStats';
import { getActivityLogs, logActivity } from '../lib/activityService';
import {
  exportAdminRegistrationsToExcel,
  exportActivityToExcel
} from '../lib/reportService';
import {
  uploadLessonAudio,
  uploadLessonImage,
  uploadLessonVideo,
  validateAudioFile,
  validateImageFile,
  validateVideoFile
} from '../lib/storageService';
import { PaginationControls, usePagination } from '../components/Pagination';
import { DashboardSectionNav, useDashboardSection } from '../components/DashboardSectionNav';
import {
  average,
  buildStudentProgressRows,
  getPackageStatus,
  getPackageStatusLabel,
  getStudentRoster,
  isDemoRoster
} from '../lib/studentProgressService';
import { formatVnd, normalizeVndAmount } from '../lib/money';
import { parseExcelCourseFile, parseExcelQuestionFile } from '../lib/excelCourseParser';
import { getEmbeddableVideoUrl, getVideoAccessHint, getVideoEmbedIssue, getVideoSourceLabel } from '../lib/videoLinks';
import { uploadCourseImage } from '../lib/storageService';
import { TeacherExamPanel } from './dashboard/TeacherExamPanel';
import { AdminExamResultsPanel } from './dashboard/AdminExamResultsPanel';
import { AdminComboPanel } from './dashboard/AdminComboPanel';
import { AdminRefundPanel } from './dashboard/AdminRefundPanel';
import { getCourseRewards } from '../lib/rewardsService';
import { AdminCreateAccountPanel } from './dashboard/AdminCreateAccountPanel';
import { getDisplayLogin } from '../lib/accountLogin';
import { toFriendlyError } from '../lib/friendlyError';
import { confirmDialog } from '../lib/confirmDialog';

const exerciseTypeLabels = {
  mcq: 'Trắc nghiệm',
  tf: 'Đúng / Sai',
  match: 'Nối cặp',
  blank: 'Điền khuyết',
  flash: 'Thẻ ghi nhớ'
};

const DRAFT_OPTION_LABELS = ['A', 'B', 'C', 'D'];

const defaultExerciseConfig = {
  type: 'mcq',
  lessonPosition: '1',
  prompt: 'Từ nào phù hợp nhất với "hello"?',
  options: ['xin chào', 'tạm biệt', 'cảm ơn', 'xin lỗi'],
  correctAnswer: 'xin chào',
  trueFalseAnswer: 'Đúng',
  pairs: [
    { term: 'Hello', answer: 'Xin chào' },
    { term: 'Teacher', answer: 'Giảng viên' },
    { term: 'Practice', answer: 'Luyện tập' }
  ],
  blankText: 'Hello, my name ____ Linh.',
  blankAnswer: 'is',
  flashFront: 'Hello',
  flashBack: 'Xin chào',
  explanation: 'Học viên cần chọn đáp án đúng theo nội dung giảng viên cấu hình.'
};

function getExerciseConfig(assignment) {
  return {
    ...defaultExerciseConfig,
    ...(assignment?.exerciseConfig || {})
  };
}

function getGeneratedQuestions(config) {
  return Array.isArray(config.generatedQuestions)
    ? config.generatedQuestions.filter((question) => question?.prompt)
    : [];
}

function formatAssignmentScope(scope) {
  return scope === 'course_buyers' ? 'Học viên đã mua khóa' : 'Học viên được chọn';
}

function AssignmentExercisePreview({ assignment, showAnswer = false }) {
  const config = getExerciseConfig(assignment);
  const generatedQuestions = getGeneratedQuestions(config);
  const options = (config.options || []).filter(Boolean);
  const pairs = (config.pairs || []).filter((pair) => pair.term || pair.answer);

  if (generatedQuestions.length) {
    return (
      <div className="assignment-exercise-preview">
        <div className="assignment-exercise-preview__head">
          <span>Bộ câu hỏi OCR</span>
          <strong>{generatedQuestions.length} câu trắc nghiệm</strong>
        </div>

        <div className="generated-question-preview">
          {generatedQuestions.map((question, index) => (
            <article key={`${question.prompt}-${index}`} className="generated-question-preview__item">
              <strong>Câu {index + 1}. {question.prompt}</strong>
              <div className="exercise-options">
                {(question.options || []).filter(Boolean).map((option) => (
                  <span
                    key={option}
                    className={showAnswer && option === question.correctAnswer ? 'answer-pill is-active' : 'answer-pill'}
                  >
                    {option}
                  </span>
                ))}
              </div>
              {showAnswer ? <div className="exercise-feedback success">Đáp án: {question.correctAnswer}</div> : null}
            </article>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="assignment-exercise-preview">
      <div className="assignment-exercise-preview__head">
        <span>{exerciseTypeLabels[config.type] || 'Bài luyện'}</span>
        <strong>Bước {config.lessonPosition || '1'} trong lộ trình</strong>
      </div>

      {config.type === 'mcq' ? (
        <>
          <p>{config.prompt}</p>
          <div className="exercise-options">
            {options.map((option) => (
              <span key={option} className="answer-pill">
                {option}
              </span>
            ))}
          </div>
        </>
      ) : null}

      {config.type === 'tf' ? (
        <>
          <p>{config.prompt}</p>
          <div className="exercise-options">
            <span className="answer-pill">Đúng</span>
            <span className="answer-pill">Sai</span>
          </div>
        </>
      ) : null}

      {config.type === 'match' ? (
        <>
          <p>{config.prompt || 'Ghép từng mục với đáp án phù hợp.'}</p>
          <div className="match-list">
            {pairs.map((pair, index) => (
              <div key={`${pair.term}-${index}`} className="match-row">
                <span>{pair.term}</span>
                <span className="exercise-chip">Chọn đáp án</span>
              </div>
            ))}
          </div>
        </>
      ) : null}

      {config.type === 'blank' ? (
        <>
          <p>{config.blankText}</p>
          <input className="lesson-input" placeholder="Nhập đáp án" readOnly />
        </>
      ) : null}

      {config.type === 'flash' ? (
        <button type="button" className="flashcard">
          <span>{config.flashFront}</span>
          <small>Bấm để xem mặt sau</small>
        </button>
      ) : null}

      {showAnswer ? (
        <div className="exercise-feedback success">
          <strong>Đáp án giáo viên:</strong>{' '}
          {config.type === 'tf'
            ? config.trueFalseAnswer
            : config.type === 'blank'
              ? config.blankAnswer
              : config.type === 'flash'
                ? config.flashBack
                : config.type === 'match'
                  ? pairs.map((pair) => `${pair.term} = ${pair.answer}`).join('; ')
                  : config.correctAnswer}
        </div>
      ) : null}
    </div>
  );
}

function DashboardShell({ title, description, metrics, loading = false, children }) {
  return (
    <div className="page">
      <section className="dashboard-head">
        <div>
          <span className="eyebrow">Bảng điều khiển</span>
          <h1>{title}</h1>
          <p>{description}</p>
        </div>
      </section>

      {/* Trong lúc tải, các chỉ số đều là 0 hoặc "—" nên đọc y hệt "bạn chưa có
          gì" — người dùng tin luôn con số sai đó rồi mới thấy nó nhảy. Che bằng
          vệt xám để rõ là chưa có số, không phải bằng không. */}
      <section className="stat-grid" aria-busy={loading}>
        {metrics.map((metric) => (
          <article key={metric.label} className="stat-card stat-card--enterprise">
            <span>{metric.label}</span>
            {loading ? (
              <strong className="stat-card__placeholder" aria-label="Đang tải số liệu" />
            ) : (
              <strong>{metric.value}</strong>
            )}
          </article>
        ))}
      </section>

      {children}
    </div>
  );
}

function AssignmentCard({ assignment }) {
  const config = getExerciseConfig(assignment);
  const generatedQuestions = getGeneratedQuestions(config);

  return (
    <article className="content-card content-card--enterprise assignment-card">
      <div className="assignment-card__head">
        <div>
          <span className="eyebrow">{assignment.courseTitle}</span>
          <h3>{assignment.title}</h3>
          <p>{assignment.lessonTitle}</p>
        </div>
        <span className="pill">{formatAssignmentScope(assignment.assignmentScope)}</span>
      </div>
      {assignment.description ? <p className="assignment-card__description">{assignment.description}</p> : null}
      <div className="assignment-card__meta">
        <span>{generatedQuestions.length ? `Bộ OCR ${generatedQuestions.length} câu` : exerciseTypeLabels[config.type] || 'Bài luyện'}</span>
        <span>Bước {config.lessonPosition || '1'} trong lộ trình</span>
        <span>{assignment.audioName || 'Chưa có audio'}</span>
        <span>{assignment.attachmentName || 'Chưa có tài liệu'}</span>
      </div>
      <AssignmentExercisePreview assignment={assignment} />
      <Link className="button-ghost" to={`/learn/${assignment.courseKey}#bai-tap-duoc-giao`}>
        Làm bài trong phòng học
      </Link>
    </article>
  );
}

export function StudentDashboardPage() {
  usePageTitle('Bảng điều khiển học viên');
  const auth = useAuth();
  const email = auth.user?.email || '';
  const [assignments, setAssignments] = useState([]);
  const [ownedCourses, setOwnedCourses] = useState([]);
  const [ownedCount, setOwnedCount] = useState(0);
  const [rewardsByCourse, setRewardsByCourse] = useState({});
  const [stats, setStats] = useState({ averageScore: null, streakDays: 0 });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;

    async function load() {
      setLoading(true);
      setLoadError('');

      try {
        const courses = await getCourseCatalog();
        const nextOwnedIds = await getOwnedCourseIds(auth.user?.id, courses);
        const nextAssignments = await getAssignmentsForStudent(email, nextOwnedIds);
        const [lessonProgress, examAttempts] = await Promise.all([
          getAllLessonProgress({ studentId: auth.user?.id, studentEmail: email }),
          getExamAttemptsForStudent(auth.user?.id, email)
        ]);

        if (active) {
          setAssignments(nextAssignments);
          // getOwnedCourseIds trả cả UUID lẫn slug của CÙNG một khóa — đếm thẳng
          // độ dài mảng thì 1 khóa thành 2. Quy về khóa trong danh mục trước.
          const ownedKeys = new Set(nextOwnedIds.map(String));
          const matched = courses.filter(
            (course) => ownedKeys.has(String(course.id)) || ownedKeys.has(String(course.databaseId))
          );
          // Mã khóa không còn trong danh mục (khóa đã xóa/ẩn, mã cũ còn lưu trên
          // máy) không mở được nên không đếm — trước đây ô số liệu ghi 6 trong
          // khi "Khóa học của tôi" chỉ có 1 khóa để bấm vào.
          setOwnedCourses(matched);
          setOwnedCount(matched.length);
          setStats(buildStudentStats({ lessonProgress, examAttempts }));
        }
      } catch (error) {
        // Thiếu catch thì bảng điều khiển kẹt ở "Đang tải nhiệm vụ học tập...".
        console.warn('[StudentDashboardPage load]', error?.message || error);
        if (active) {
          setLoadError(toFriendlyError(error, 'Chưa tải được dữ liệu học tập.'));
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void load();

    return () => {
      active = false;
    };
  }, [auth.user?.id, email, reloadKey]);

  useEffect(() => {
    let active = true;
    Promise.all(ownedCourses.map((course) => getCourseRewards(course.databaseId, auth.session?.access_token))).then(
      (results) => {
        if (!active) return;
        setRewardsByCourse(
          Object.fromEntries(ownedCourses.map((course, index) => [course.id, results[index]]).filter(([, item]) => item))
        );
      }
    );
    return () => {
      active = false;
    };
  }, [ownedCourses, auth.session?.access_token]);

  // Chuỗi theo luật 2 cúp mỗi ngày; chưa có dữ liệu cúp thì giữ cách tính cũ.
  const rewardList = Object.values(rewardsByCourse);
  const streakDays = rewardList.length
    ? Math.max(...rewardList.map((item) => item.streak.current))
    : stats.streakDays;

  const metrics = useMemo(
    () => [
      { label: 'Khóa đã sở hữu', value: String(ownedCount) },
      { label: 'Nhiệm vụ khả dụng', value: String(assignments.length) },
      // Chưa nộp bài nào chấm điểm thì để gạch ngang, không hiện 0% vì hai
      // trạng thái đó khác hẳn nhau với học viên.
      { label: 'Điểm trung bình', value: stats.averageScore === null ? '—' : `${stats.averageScore}%` },
      { label: 'Chuỗi học tập', value: streakDays > 0 ? `${streakDays} ngày` : '—' }
    ],
    [assignments.length, ownedCount, stats.averageScore, streakDays]
  );
  const assignmentPagination = usePagination(assignments, {
    pageSize: 4,
    resetKey: `${email}|${assignments.length}`
  });

  return (
    <DashboardShell
      title="Bảng điều khiển học viên"
      description="Theo dõi khóa học đã mua, bài học được giao, kết quả học tập và tiến độ chứng chỉ."
      metrics={metrics}
      loading={loading}
    >
      <section className="section split-layout">
        <div className="content-card content-card--enterprise">
          <h2>Bài học được giao</h2>
          {/* Một dòng chữ "Đang tải..." không cho biết sắp có bao nhiêu thứ và
              làm cả khối co giật khi dữ liệu về. Dựng sẵn 3 vệt đúng kích thước
              thẻ nhiệm vụ. */}
          {loading ? (
            <div className="assignment-list" aria-busy="true" aria-label="Đang tải nhiệm vụ học tập">
              {[0, 1, 2].map((index) => (
                <div key={index} className="assignment-card-skeleton" />
              ))}
            </div>
          ) : null}
          {!loading && loadError ? (
            <div className="empty-state">
              <p role="alert">{loadError}</p>
              <button type="button" className="button" onClick={() => setReloadKey((value) => value + 1)}>
                Thử lại
              </button>
            </div>
          ) : null}
          {!loading && !loadError && assignments.length === 0 ? (
            <p className="empty-state">Chưa có nhiệm vụ học tập. Vui lòng liên hệ giảng viên để được cấp quyền.</p>
          ) : null}
          <div className="assignment-list">
            {assignmentPagination.pageItems.map((assignment) => (
              <AssignmentCard key={assignment.id} assignment={assignment} />
            ))}
          </div>
          <PaginationControls {...assignmentPagination} label="nhiệm vụ" />
        </div>

        <div className="content-card content-card--enterprise">
          {/* Lối vào học chính của học viên — trước đây bảng điều khiển chỉ có
              con số "Khóa đã sở hữu" mà không có đường bấm vào khóa. */}
          <h2>Khóa học của tôi</h2>
          {loading ? null : ownedCourses.length ? (
            <ul className="student-course-links">
              {ownedCourses.map((course) => (
                <li key={course.id}>
                  <span>
                    {course.title}
                    {rewardsByCourse[course.id] ? (
                      <small className="student-course-links__rewards">
                        Chuỗi {rewardsByCourse[course.id].streak.current} ngày · Đã đạt{' '}
                        {rewardsByCourse[course.id].completion.done}/{rewardsByCourse[course.id].completion.total} cúp bắt buộc
                      </small>
                    ) : null}
                  </span>
                  {rewardsByCourse[course.id]?.certificate ? (
                    <Link className="button-ghost" to={`/certificate/${rewardsByCourse[course.id].courseId}`}>
                      Chứng chỉ
                    </Link>
                  ) : null}
                  <Link className="button" to={`/learn/${course.id}`}>
                    Vào học
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <div className="empty-state student-course-links__empty">
              <p>Bạn chưa sở hữu khóa học nào.</p>
              <Link className="button" to="/courses">
                Xem khóa học
              </Link>
            </div>
          )}
        </div>
      </section>
    </DashboardShell>
  );
}

function createCourseSlug(title) {
  return String(title || 'khoa-hoc')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'khoa-hoc';
}

function normalizeManagedCourse(course, index = 0) {
  const priceValue = normalizeVndAmount(course.priceValue ?? course.price);
  return {
    id: course.id || course.slug || `course-${index + 1}`,
    title: course.title || 'Khóa học chưa đặt tên',
    summary: course.summary || course.description || '',
    category: course.category || 'Kỹ năng cốt lõi',
    level: course.level || 'Nền tảng',
    duration: course.duration || '6 tuần',
    lessonsCount: Number(course.lessonsCount || course.lessons_count || course.sections?.reduce((sum, section) => sum + (section.lessons?.length || 0), 0) || 12),
    priceValue,
    price: formatVnd(priceValue),
    status: course.status || 'published',
    publishedAt: course.publishedAt || 'Đã đăng',
    packageTotalSessions: course.packageTotalSessions ?? course.package_total_sessions ?? null,
    packageDurationMonths: course.packageDurationMonths ?? course.package_duration_months ?? null,
    sections: Array.isArray(course.sections) ? course.sections : []
  };
}

function createEmptyCourseDraft() {
  return {
    title: '',
    category: 'Kỹ năng cốt lõi',
    level: 'Nền tảng',
    duration: '6 tuần',
    lessonsCount: '12',
    price: '490000',
    summary: '',
    bannerUrl: null,
    packageTotalSessions: '',
    packageDurationMonths: '',
    sections: []
  };
}

const TEACHER_COURSE_DRAFT_STORAGE_KEY = 'teacher-course-draft-v1';
const TEACHER_DASHBOARD_UI_STORAGE_KEY = 'teacher-dashboard-ui-v1';

function getTeacherCourseDraftKey(teacherId = 'local') {
  return `${TEACHER_COURSE_DRAFT_STORAGE_KEY}:${teacherId || 'local'}`;
}

function getTeacherDashboardUiKey(teacherId = 'local') {
  return `${TEACHER_DASHBOARD_UI_STORAGE_KEY}:${teacherId || 'local'}`;
}

function readTeacherCourseDraft(teacherId) {
  try {
    const rawValue = localStorage.getItem(getTeacherCourseDraftKey(teacherId));
    if (!rawValue) return null;
    const parsedValue = JSON.parse(rawValue);
    return parsedValue && typeof parsedValue === 'object' ? parsedValue : null;
  } catch {
    return null;
  }
}

function writeTeacherCourseDraft(teacherId, draftState) {
  try {
    localStorage.setItem(getTeacherCourseDraftKey(teacherId), JSON.stringify({
      ...draftState,
      savedAt: new Date().toISOString()
    }));
  } catch {
    // ignore storage failures
  }
}

function clearTeacherCourseDraft(teacherId) {
  try {
    localStorage.removeItem(getTeacherCourseDraftKey(teacherId));
  } catch {
    // ignore storage failures
  }
}

function readTeacherDashboardUiState(teacherId) {
  try {
    const rawValue = localStorage.getItem(getTeacherDashboardUiKey(teacherId));
    if (!rawValue) return null;
    const parsedValue = JSON.parse(rawValue);
    return parsedValue && typeof parsedValue === 'object' ? parsedValue : null;
  } catch {
    return null;
  }
}

function writeTeacherDashboardUiState(teacherId, uiState) {
  try {
    localStorage.setItem(
      getTeacherDashboardUiKey(teacherId),
      JSON.stringify({
        ...uiState,
        savedAt: new Date().toISOString()
      })
    );
  } catch {
    // ignore storage failures
  }
}

function isCourseDraftDirty(draftState) {
  const defaultDraft = createEmptyCourseDraft();
  const draft = draftState?.courseDraft || defaultDraft;
  const manualDraft = draftState?.manualLessonDraft || {};

  return Boolean(
    draftState?.editingCourseId ||
      draftState?.courseInputMode !== 'manual' ||
      draftState?.importDriveLink?.trim() ||
      draft.title?.trim() ||
      draft.summary?.trim() ||
      draft.sections?.length ||
      String(draft.price || '') !== defaultDraft.price ||
      String(draft.lessonsCount || '') !== defaultDraft.lessonsCount ||
      draft.category !== defaultDraft.category ||
      draft.level !== defaultDraft.level ||
      draft.duration !== defaultDraft.duration ||
      manualDraft.lessonsText?.trim() ||
      (manualDraft.sectionTitle && manualDraft.sectionTitle !== 'Nội dung chính')
  );
}

// Gợi ý cho ô "Dạng bài" trong panel soạn bài — không giới hạn cứng, giảng
// viên vẫn nhập được dạng khác (ví dụ dạng lấy từ file Excel).
const DRAFT_LESSON_EXERCISE_TYPES = [
  'Video bài giảng',
  'Nhập thủ công',
  'Luyện nghe',
  'Luyện đọc',
  'Từ vựng',
  'Ngữ pháp',
  'Luyện nói',
  'Bài kiểm tra'
];

function flattenDraftLessons(sections = []) {
  return sections.flatMap((section, sectionIndex) =>
    (section.lessons || []).map((lesson, lessonIndex) => ({
      ...lesson,
      sectionIndex,
      lessonIndex,
      sectionTitle: section.title
    }))
  );
}

function getDraftLessonKey(lesson) {
  return lesson?.id || `${lesson?.sectionIndex || 0}-${lesson?.lessonIndex || 0}`;
}

// ─── Câu hỏi nhiều dạng trong màn Confirm ────────────────────────────────────
// Trình soạn giữ song song bản text đang gõ (`pairsText`, `acceptedAnswersText`)
// và bản đã tách (`pairs`, `acceptedAnswers`) mà học viên dùng để làm bài — gõ
// dở một dòng "dog =" thì không bị mất chữ, còn dữ liệu lưu xuống vẫn đúng
// định dạng chung với trình soạn ở Phòng học.

function getDraftQuestionType(question) {
  return LESSON_QUESTION_TYPES.some((item) => item.value === question?.type) ? question.type : 'multiple_choice';
}

function getAcceptedAnswersText(question) {
  if (typeof question?.acceptedAnswersText === 'string') {
    return question.acceptedAnswersText;
  }
  return (question?.acceptedAnswers || []).join(', ');
}

function getPairsText(question) {
  if (typeof question?.pairsText === 'string') {
    return question.pairsText;
  }
  return (question?.pairs || []).map((pair) => `${pair.left} = ${pair.right}`).join('\n');
}

function getReadingWordsText(question) {
  if (typeof question?.readingWordsText === 'string') {
    return question.readingWordsText;
  }
  return formatReadingWordsText(question?.readingWords || []);
}

function parseAcceptedAnswers(text) {
  return String(text || '')
    .split(',')
    .map((answer) => answer.trim())
    .filter(Boolean);
}

function parsePairs(text) {
  return String(text || '')
    .split('\n')
    .map((line) => {
      const [left, ...rest] = line.split('=');
      return { left: String(left || '').trim(), right: rest.join('=').trim() };
    })
    .filter((pair) => pair.left && pair.right);
}

// Đổi dạng câu thì bỏ dữ liệu của dạng cũ, tránh lưu kèm đáp án thừa gây nhầm.
function buildDraftQuestionTypePatch(question, type) {
  const base = {
    type,
    correctAnswer: type === 'true_false' ? 'true' : '',
    answer: type === 'true_false' ? 'true' : '',
    acceptedAnswers: [],
    acceptedAnswersText: '',
    pairs: [],
    pairsText: '',
    readingWords: [],
    readingWordsText: '',
    sampleAnswer: '',
    // Câu không có đề bài bị server loại khi lưu; ô luyện đọc gần như luôn dùng
    // đúng một câu đề nên điền sẵn thay vì để giáo viên mất câu vì bỏ trống.
    ...(type === 'reading' && !String(question?.prompt || '').trim()
      ? { prompt: DEFAULT_READING_PROMPT }
      : {})
  };

  if (type !== 'multiple_choice') {
    return { ...base, options: [] };
  }

  // Quay lại trắc nghiệm: dựng lại khung 4 lựa chọn trống nếu đã bị xóa.
  const options = (question?.options || []).filter((option) => option?.label);
  return {
    ...base,
    options: options.length ? options : DRAFT_OPTION_LABELS.map((label) => ({ label, text: '' }))
  };
}

function getCourseQuestionCount(sections = []) {
  return sections.reduce(
    (total, section) =>
      total +
      (section.lessons || []).reduce(
        (lessonTotal, lesson) => lessonTotal + (lesson.questionCount || lesson.exercises?.length || lesson.questions?.length || 0),
        0
      ),
    0
  );
}

function LessonStudentViewPreview({ lesson, showAnswers = false }) {
  // Xem trước theo đúng cấu trúc học viên thấy: từng tab bài tập một nhóm riêng.
  const exerciseTabs = getExerciseTabs(buildLessonTabs(lesson));
  const rawVideoUrl = lesson?.videoUrl || lesson?.videoEmbedUrl || '';
  const videoUrl = getEmbeddableVideoUrl(rawVideoUrl);
  const videoIssue = getVideoEmbedIssue(rawVideoUrl);
  const videoAccessHint = getVideoAccessHint(rawVideoUrl);

  return (
    <div className="lesson-student-preview">
      <div className="section-head">
        <div>
          <span className="eyebrow">Student view</span>
          <h3>{lesson?.title || 'Bài học'}</h3>
          <p>{lesson?.note || lesson?.exerciseType || 'Bài học học sinh sẽ nhìn thấy.'}</p>
        </div>
        <span className="pill">{showAnswers ? 'Có đáp án' : 'Ẩn đáp án'}</span>
      </div>

      {rawVideoUrl && !videoUrl ? (
        <div className="lesson-video-warning">
          <strong>Video chưa thể nhúng</strong>
          <p>{videoIssue || 'Link video hiện tại chưa thể phát trực tiếp trong trang học.'}</p>
          <a className="button-ghost" href={rawVideoUrl} target="_blank" rel="noreferrer">
            Mở link gốc
          </a>
        </div>
      ) : null}

      {videoUrl ? (
        <div className="lesson-video-panel lesson-video-panel--preview">
          {videoAccessHint ? (
            <div className="lesson-video-panel__notice">
              <div>
                <strong>Video Google Drive</strong>
                <p>{videoAccessHint} Nếu video vẫn trắng, hãy mở preview để kiểm tra file đã được Google xử lý xong chưa.</p>
              </div>
              <a className="button-ghost" href={videoUrl} target="_blank" rel="noreferrer">
                Mở preview
              </a>
            </div>
          ) : null}
          <div className="lesson-video-panel__frame">
            <iframe
              src={videoUrl}
              title={lesson?.videoTitle || lesson?.title || 'Video bài học'}
              allow="autoplay; fullscreen; picture-in-picture"
              allowFullScreen
            />
          </div>
          <div className="lesson-video-panel__meta">
            <strong>{lesson?.videoTitle || lesson?.title || 'Video bài học'}</strong>
            <span>{getVideoSourceLabel(rawVideoUrl)}</span>
          </div>
        </div>
      ) : null}

      {lesson?.audioUrl || lesson?.imageUrl ? (
        <div className="lesson-asset-strip">
          {lesson.audioUrl ? (
            <div className="lesson-upload-box">
              <strong>{lesson.audioName || 'File nghe'}</strong>
              <ListeningAudio
                src={lesson.audioUrl}
                label={lesson.audioName || 'File nghe'}
                className="lesson-audio"
              />
            </div>
          ) : null}
          {lesson.imageUrl ? (
            <div className="lesson-upload-box">
              <strong>{lesson.imageName || 'Ảnh minh họa'}</strong>
              <img className="lesson-image-preview" src={lesson.imageUrl} alt={lesson.imageName || lesson.title} />
            </div>
          ) : null}
        </div>
      ) : null}

      {exerciseTabs.length ? (
        exerciseTabs.map((tab) => (
          <div key={tab.id} className="generated-question-preview">
            <div className="generated-question-preview__tab-head">
              <strong>{tab.title}</strong>
              <span className="pill">{countLessonTabQuestions(tab)} câu</span>
            </div>

            {tab.exercises.length ? (
              tab.exercises.map((rawExercise, index) => {
                // Chuẩn hóa bằng đúng hàm học viên dùng, để xem trước phản ánh
                // được cả 6 dạng câu chứ không riêng trắc nghiệm.
                const exercise = normalizeLessonQuestion(rawExercise, index);
                const correctAnswerText = formatLessonCorrectAnswer(exercise);

                return (
                  <article
                    key={exercise.id || `${lesson.id}-${tab.id}-preview-${index}`}
                    className="generated-question-preview__item"
                  >
                    <div className="generated-question-preview__head">
                      <strong>{exercise.prompt || `${tab.title} - Câu ${rawExercise.number || index + 1}`}</strong>
                      <span className="pill">{getLessonQuestionTypeLabel(exercise.type)}</span>
                    </div>

                    {exercise.imageUrl ? (
                      <img
                        className="lesson-image-preview"
                        src={exercise.imageUrl}
                        alt={exercise.imageName || `Ảnh câu ${index + 1}`}
                        loading="lazy"
                      />
                    ) : null}

                    {/* File nghe riêng của câu — nghe thử ngay trong bản xem trước
                        để biết học viên có nghe được không trước khi đăng. */}
                    {exercise.audioUrl ? (
                      <ListeningAudio
                        src={exercise.audioUrl}
                        label={exercise.audioName || `File nghe câu ${index + 1}`}
                        className="lesson-audio"
                      />
                    ) : null}

                    {exercise.type === 'multiple_choice' ? (
                      exercise.options.length ? (
                        <div className="exercise-options">
                          {exercise.options.map((option) => (
                            <span
                              key={`${exercise.id}-${option.label}`}
                              className={
                                showAnswers && `${option.label}. ${option.text}` === correctAnswerText
                                  ? 'answer-pill is-correct'
                                  : 'answer-pill'
                              }
                            >
                              {option.label}. {option.text}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="empty-state">Câu này chưa có lựa chọn đáp án.</p>
                      )
                    ) : null}

                    {exercise.type === 'matching' && exercise.pairs.length ? (
                      <div className="exercise-options">
                        {exercise.pairs.map((pair) => (
                          <span key={`${exercise.id}-${pair.left}`} className="answer-pill">
                            {pair.left} → {showAnswers ? pair.right : '?'}
                          </span>
                        ))}
                      </div>
                    ) : null}

                    {exercise.type === 'reading' ? (
                      <ReadingWordCards words={exercise.readingWords} />
                    ) : null}

                    {showAnswers && correctAnswerText ? (
                      <div className="exercise-feedback success">Đáp án: {correctAnswerText}</div>
                    ) : null}

                    {/* Dạng tự luận và luyện đọc vốn không có đáp án đúng — cảnh
                        báo ở đây sẽ là báo động giả. */}
                    {!correctAnswerText && !['writing', 'reading'].includes(exercise.type) ? (
                      <div className="exercise-feedback">
                        ⚠️ Câu này chưa có đáp án đúng nên sẽ bị loại khỏi tổng điểm.
                      </div>
                    ) : null}
                  </article>
                );
              })
            ) : (
              <p className="empty-state">Tab này chưa có câu hỏi.</p>
            )}
          </div>
        ))
      ) : (
        <div className="generated-question-preview">
          <p className="empty-state">Chủ đề này chưa có bài tập.</p>
        </div>
      )}
    </div>
  );
}

export function TeacherDashboardPage() {
  usePageTitle('Bảng điều khiển giảng viên');
  const auth = useAuth();
  const teacherId = auth.user?.id || 'local';
  const [teacherCourses, setTeacherCourses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState({ type: '', text: '' });
  const [courseDraft, setCourseDraft] = useState(() => createEmptyCourseDraft());
  const [editingCourseId, setEditingCourseId] = useState('');
  const [uploadingBanner, setUploadingBanner] = useState(false);
  const [bannerUploadError, setBannerUploadError] = useState('');
  const [courseInputMode, setCourseInputMode] = useState('manual');
  const [manualLessonDraft, setManualLessonDraft] = useState({
    sectionTitle: 'Nội dung chính',
    lessonsText: ''
  });
  const [importMessage, setImportMessage] = useState({ type: '', text: '' });
  const [importDriveLink, setImportDriveLink] = useState('');
  const [selectedDraftLessonId, setSelectedDraftLessonId] = useState('');
  const [studentPreviewLessonId, setStudentPreviewLessonId] = useState('');
  // Tab bài tập đang được soạn trong bài học đang chọn.
  const [activeDraftTabId, setActiveDraftTabId] = useState('');
  const [draggedDraftLessonId, setDraggedDraftLessonId] = useState('');
  const [draftLessonDropTarget, setDraftLessonDropTarget] = useState(null);
  const [draggedDraftSectionIndex, setDraggedDraftSectionIndex] = useState(null);
  const [draftSectionDropTarget, setDraftSectionDropTarget] = useState(null);
  const [draftHydratedTeacherId, setDraftHydratedTeacherId] = useState('');
  const [coursePublisherOpen, setCoursePublisherOpen] = useState(false);
  const [activeCoursesOpen, setActiveCoursesOpen] = useState(false);
  const [expandedCourseId, setExpandedCourseId] = useState('');
  const importLessonStripRef = useRef(null);
  // Chỉ chạy lại khi có/mất phiên, KHÔNG chạy lại khi token tự làm mới
  // (Supabase làm mới khoảng mỗi giờ và khi quay lại tab) — trước đây mỗi lần
  // như vậy lại tải lại toàn bộ dữ liệu và nháy màn hình đang chờ.
  const hasAccessToken = Boolean(auth.session?.access_token);

  useEffect(() => {
    let active = true;

    async function loadTeacherCourses() {
      setLoading(true);
      try {
        const storedCourses = readTeacherManagedCourses(teacherId);
        const remoteCourses = await getMyCourses({ accessToken: auth.session?.access_token });

        // Hỏi được server → server là nguồn thật, dọn khỏi cache những khóa đã
        // bị xóa nơi khác. Không hỏi được (mất mạng, hết phiên) → giữ nguyên
        // cache, thà hiện thừa còn hơn xóa trắng danh sách của giáo viên.
        const reachedServer = Array.isArray(remoteCourses);
        const keptLocalCourses = reachedServer
          ? reconcileManagedCourses(storedCourses, remoteCourses)
          : Array.isArray(storedCourses)
            ? storedCourses
            : [];

        // remoteCourses đứng trước để dedupeCourseList ưu tiên bản của server.
        const mergedCourses = dedupeCourseList([...(remoteCourses || []), ...keptLocalCourses]);

        if (active) {
          setTeacherCourses(mergedCourses);
        }
        writeTeacherManagedCourses(teacherId, mergedCourses);
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void loadTeacherCourses();

    return () => {
      active = false;
    };
  }, [teacherId, hasAccessToken]);

  // Số học sinh thật của các khóa mình dạy (server lọc theo teacher_id). Roster
  // demo (không gọi được server) thì bỏ qua — không đưa số bịa lên chỉ số.
  const [teacherRoster, setTeacherRoster] = useState(null);
  useEffect(() => {
    let active = true;
    void getStudentRoster({ accessToken: auth.session?.access_token }).then((rows) => {
      if (active) {
        setTeacherRoster(isDemoRoster(rows) ? null : rows);
      }
    });
    return () => {
      active = false;
    };
  }, [hasAccessToken]);

  useEffect(() => {
    setDraftHydratedTeacherId('');
    const savedDraft = readTeacherCourseDraft(teacherId);
    const savedUiState = readTeacherDashboardUiState(teacherId);

    if (savedDraft && isCourseDraftDirty(savedDraft)) {
      const restoredCourseDraft = {
        ...createEmptyCourseDraft(),
        ...(savedDraft.courseDraft || {}),
        sections: Array.isArray(savedDraft.courseDraft?.sections) ? savedDraft.courseDraft.sections : []
      };
      const restoredManualDraft = {
        sectionTitle: 'Nội dung chính',
        lessonsText: '',
        ...(savedDraft.manualLessonDraft || {})
      };

      setCourseDraft(restoredCourseDraft);
      setEditingCourseId(savedDraft.editingCourseId || '');
      setCourseInputMode(savedDraft.courseInputMode || 'manual');
      setManualLessonDraft(restoredManualDraft);
      setImportDriveLink(savedDraft.importDriveLink || '');
      setSelectedDraftLessonId(savedDraft.selectedDraftLessonId || '');
      setStudentPreviewLessonId(savedDraft.studentPreviewLessonId || '');
      setImportMessage({ type: 'info', text: 'Đã khôi phục bản nháp đang làm dở.' });
    } else {
      setCourseDraft(createEmptyCourseDraft());
      setEditingCourseId('');
      setCourseInputMode('manual');
      setManualLessonDraft({ sectionTitle: 'Nội dung chính', lessonsText: '' });
      setImportDriveLink('');
      setSelectedDraftLessonId('');
      setStudentPreviewLessonId('');
    }

    setCoursePublisherOpen(Boolean(savedUiState?.coursePublisherOpen ?? isCourseDraftDirty(savedDraft)));
    setActiveCoursesOpen(Boolean(savedUiState?.activeCoursesOpen));
    setExpandedCourseId(savedUiState?.expandedCourseId || '');
    setDraftHydratedTeacherId(teacherId);
  }, [teacherId]);

  useEffect(() => {
    if (draftHydratedTeacherId !== teacherId) {
      return;
    }

    const draftState = {
      courseDraft,
      editingCourseId,
      courseInputMode,
      manualLessonDraft,
      importDriveLink,
      selectedDraftLessonId,
      studentPreviewLessonId
    };

    if (isCourseDraftDirty(draftState)) {
      writeTeacherCourseDraft(teacherId, draftState);
    } else {
      clearTeacherCourseDraft(teacherId);
    }
  }, [
    courseDraft,
    courseInputMode,
    draftHydratedTeacherId,
    editingCourseId,
    importDriveLink,
    manualLessonDraft,
    selectedDraftLessonId,
    studentPreviewLessonId,
    teacherId
  ]);

  useEffect(() => {
    if (draftHydratedTeacherId !== teacherId) {
      return;
    }

    writeTeacherDashboardUiState(teacherId, {
      coursePublisherOpen,
      activeCoursesOpen,
      expandedCourseId
    });
  }, [activeCoursesOpen, coursePublisherOpen, draftHydratedTeacherId, expandedCourseId, teacherId]);

  const studentRows = useMemo(() => buildStudentProgressRows(teacherCourses), [teacherCourses]);

  const courseStats = useMemo(
    () =>
      teacherCourses.map((course) => {
        const students = studentRows.filter((student) => student.courseId === course.id);
        return {
          ...course,
          studentsCount: students.length,
          averageProgress: average(students.map((student) => student.progress)),
          averageScore: average(students.map((student) => student.score))
        };
      }),
    [studentRows, teacherCourses]
  );

  const averageScore = average(studentRows.map((student) => student.score));
  const publishedCount = teacherCourses.filter((course) => course.status === 'published').length;
  // studentRows chỉ là dữ liệu demo cũ (luôn rỗng với khóa thật) → ưu tiên
  // roster thật; chưa có điểm thật thì hiện gạch ngang thay vì 0%.
  const activeStudentCount = teacherRoster
    ? new Set(teacherRoster.map((row) => row.studentId)).size
    : studentRows.length;
  const averageScoreLabel = studentRows.length ? `${averageScore}%` : '—';

  const metrics = useMemo(
    () => [
      { label: 'Khóa đã đăng', value: String(teacherCourses.length) },
      { label: 'Đang công khai', value: String(publishedCount) },
      { label: 'Học sinh đang học', value: String(activeStudentCount) },
      { label: 'Hiệu quả trung bình', value: averageScoreLabel }
    ],
    [activeStudentCount, averageScoreLabel, publishedCount, teacherCourses.length]
  );
  const courseStatsPagination = usePagination(courseStats, {
    pageSize: 4,
    resetKey: `${teacherId}|${courseStats.length}`
  });
  // Rail của giảng viên trước đây có 5 nút nhưng chỉ 1 nút gắn onClick — 4 nút
  // còn lại trông bấm được mà không dẫn đi đâu. Giờ mỗi mục là một phần thật.
  const teacherSections = useMemo(
    () => [
      { id: 'tong-quan', label: 'Tổng quan' },
      { id: 'khoa-hoc', label: 'Soạn khóa học' },
      { id: 'de-thi', label: 'Đề thi & kết quả' }
    ],
    []
  );
  const { activeId: teacherSection, setActiveId: setTeacherSection } = useDashboardSection(teacherSections);
  const expandedCourse = useMemo(
    () => courseStats.find((course) => course.id === expandedCourseId) || null,
    [courseStats, expandedCourseId]
  );
  const draftLessons = useMemo(() => flattenDraftLessons(courseDraft.sections), [courseDraft.sections]);
  const selectedDraftLesson =
    draftLessons.find((lesson) => getDraftLessonKey(lesson) === selectedDraftLessonId) || draftLessons[0] || null;
  const studentPreviewLesson =
    draftLessons.find((lesson) => getDraftLessonKey(lesson) === studentPreviewLessonId) || selectedDraftLesson;
  // Bài đang được kéo, lấy từ danh sách đã làm phẳng vì chỉ ở đó bài học mới có
  // sectionIndex — cần biết bài xuất phát từ chương nào để tô đúng chương đích.
  const draggedDraftLesson = draggedDraftLessonId
    ? draftLessons.find((lesson) => getDraftLessonKey(lesson) === draggedDraftLessonId) || null
    : null;
  const selectedDraftLessonSection = selectedDraftLesson
    ? courseDraft.sections[selectedDraftLesson.sectionIndex] || null
    : null;
  // Chủ đề đang soạn được nhìn dưới dạng tab: 1 tab video + N tab bài tập.
  const selectedDraftTabs = useMemo(() => buildLessonTabs(selectedDraftLesson), [selectedDraftLesson]);
  const selectedDraftExerciseTabs = useMemo(() => getExerciseTabs(selectedDraftTabs), [selectedDraftTabs]);
  const activeDraftTab =
    selectedDraftExerciseTabs.find((tab) => tab.id === activeDraftTabId) || selectedDraftExerciseTabs[0] || null;
  const activeDraftTabQuestions = Array.isArray(activeDraftTab?.exercises) ? activeDraftTab.exercises : [];

  // Đổi bài học → chọn lại tab bài tập đầu tiên; tab vừa bị xóa cũng rơi về đây.
  useEffect(() => {
    setActiveDraftTabId((previous) =>
      previous && selectedDraftExerciseTabs.some((tab) => tab.id === previous)
        ? previous
        : selectedDraftExerciseTabs[0]?.id || ''
    );
  }, [selectedDraftLessonId, selectedDraftExerciseTabs]);
  const hasDraftAudio = draftLessons.some((lesson) => lesson.audioUrl || lesson.audioName);
  const hasDraftImage = draftLessons.some((lesson) => lesson.imageUrl || lesson.imageName);
  const hasDraftVideo = draftLessons.some((lesson) => lesson.videoUrl);
  const importSteps = [
    { label: '1. Tạo bài học', done: draftLessons.length > 0 },
    { label: '2. Link video Drive', done: hasDraftVideo },
    { label: '3. Tài nguyên phụ', done: hasDraftAudio || hasDraftImage, optional: true },
    { label: '4. Confirm & đăng', done: draftLessons.length > 0 && courseDraft.title.trim() }
  ];

  useEffect(() => {
    if (!draftLessons.length) {
      setSelectedDraftLessonId('');
      setStudentPreviewLessonId('');
      return;
    }

    if (!draftLessons.some((lesson) => getDraftLessonKey(lesson) === selectedDraftLessonId)) {
      const firstLessonKey = getDraftLessonKey(draftLessons[0]);
      setSelectedDraftLessonId(firstLessonKey);
      setStudentPreviewLessonId(firstLessonKey);
    }
  }, [draftLessons, selectedDraftLessonId]);

  useEffect(() => {
    if (expandedCourseId && !courseStatsPagination.pageItems.some((course) => course.id === expandedCourseId)) {
      setExpandedCourseId('');
    }
  }, [courseStatsPagination.pageItems, expandedCourseId]);

  function updateDraft(field, value) {
    setCourseDraft((previous) => ({ ...previous, [field]: value }));
  }

  function updateDraftSections(sections) {
    const normalizedSections = sections.map((section) => ({
      ...section,
      lessons: (section.lessons || []).map((lesson, lessonIndex) => ({
        ...lesson,
        lessonNumber: String(lessonIndex + 1),
        position: lessonIndex + 1
      }))
    }));
    const lessonsCount = normalizedSections.reduce((count, section) => count + ((section.lessons || []).length), 0);
    const firstLesson = normalizedSections.flatMap((section) => section.lessons || [])[0];
    setCourseDraft((previous) => ({
      ...previous,
      sections: normalizedSections,
      lessonsCount: String(lessonsCount || previous.lessonsCount || 1)
    }));
    if (firstLesson) {
      setSelectedDraftLessonId(firstLesson.id);
      setStudentPreviewLessonId(firstLesson.id);
    }
  }

  function updateDraftSectionsInPlace(nextSections, options = {}) {
    const normalizedSections = nextSections.map((section) => ({
      ...section,
      lessons: (section.lessons || []).map((lesson, lessonIndex) => ({
        ...lesson,
        lessonNumber: String(lessonIndex + 1),
        position: lessonIndex + 1
      }))
    }));
    const lessonsCount = normalizedSections.reduce((count, section) => count + ((section.lessons || []).length), 0);
    setCourseDraft((previous) => ({
      ...previous,
      sections: normalizedSections,
      lessonsCount: String(lessonsCount || previous.lessonsCount || 1)
    }));

    if (options.focusLessonId) {
      setSelectedDraftLessonId(options.focusLessonId);
    }

    if (options.previewLessonId || options.focusLessonId) {
      setStudentPreviewLessonId(options.previewLessonId || options.focusLessonId);
    }
  }

  function createDraftLesson(sectionTitle, lessonNumber) {
    const nextNumber = Number(lessonNumber) || 1;
    return {
      id: `draft-lesson-${Date.now()}-${Math.round(Math.random() * 1000)}`,
      title: `Bài ${nextNumber} mới`,
      lessonNumber: String(nextNumber),
      exerciseType: 'Nhập thủ công',
      status: 'active',
      note: `Bài ${nextNumber} · Nhập thủ công`,
      sectionTitle: sectionTitle || 'Nội dung chính',
      questionCount: 0,
      questions: [],
      exercises: []
    };
  }

  function addDraftLessonAfter(sectionIndex, lessonIndex) {
    const nextSections = courseDraft.sections.map((section, currentSectionIndex) => {
      if (currentSectionIndex !== sectionIndex) {
        return section;
      }

      const lessons = Array.isArray(section.lessons) ? [...section.lessons] : [];
      const insertIndex = Number.isInteger(lessonIndex) ? lessonIndex + 1 : lessons.length;
      const nextLesson = createDraftLesson(section.title, insertIndex + 1);
      lessons.splice(insertIndex, 0, nextLesson);

      return {
        ...section,
        lessons
      };
    });

    updateDraftSectionsInPlace(nextSections, {
      focusLessonId: nextSections[sectionIndex]?.lessons?.[Number.isInteger(lessonIndex) ? lessonIndex + 1 : nextSections[sectionIndex]?.lessons?.length - 1]?.id,
      previewLessonId: nextSections[sectionIndex]?.lessons?.[Number.isInteger(lessonIndex) ? lessonIndex + 1 : nextSections[sectionIndex]?.lessons?.length - 1]?.id
    });
  }

  // Chương luôn sinh ra kèm sẵn 1 bài: quy ước của trình soạn là "có chương mới
  // có bài" và không được để chương rỗng, nên không bao giờ tạo ra chương trắng
  // để giảng viên phải nhớ quay lại điền.
  function addDraftSectionAtEnd() {
    const nextSectionNumber = courseDraft.sections.length + 1;
    const sectionTitle = `Chương ${nextSectionNumber}`;
    const firstLesson = createDraftLesson(sectionTitle, 1);

    updateDraftSectionsInPlace([...courseDraft.sections, { title: sectionTitle, lessons: [firstLesson] }], {
      focusLessonId: firstLesson.id,
      previewLessonId: firstLesson.id
    });
  }

  // Đổi tên chương: đồng bộ luôn sectionTitle đang lưu trong từng bài học của
  // chương đó, vì bài học giữ bản sao tên chương (dùng khi hiển thị/đăng bài).
  function renameDraftSection(sectionIndex, title) {
    setCourseDraft((previous) => ({
      ...previous,
      sections: previous.sections.map((section, index) =>
        index === sectionIndex
          ? {
              ...section,
              title,
              lessons: (section.lessons || []).map((lesson) => ({ ...lesson, sectionTitle: title }))
            }
          : section
      )
    }));
  }

  async function removeDraftSection(sectionIndex) {
    const section = courseDraft.sections[sectionIndex];
    const lessonCount = Array.isArray(section?.lessons) ? section.lessons.length : 0;

    if (
      lessonCount > 0 &&
      !await confirmDialog(`Xóa chương "${section?.title || 'Chưa đặt tên'}" cùng ${lessonCount} bài học bên trong?`)
    ) {
      return;
    }

    updateDraftSectionsInPlace(courseDraft.sections.filter((_, index) => index !== sectionIndex));
  }

  async function removeDraftLesson(sectionIndex, lessonIndex) {
    const targetSection = courseDraft.sections[sectionIndex];
    const lesson = targetSection?.lessons?.[lessonIndex];

    // Bài cuối cùng của chương: chương không được để rỗng nên xóa bài này đồng
    // nghĩa xóa cả chương — nói thẳng trong hộp xác nhận thay vì âm thầm để lại
    // một chương trắng.
    if ((targetSection?.lessons?.length || 0) <= 1) {
      if (
        !await confirmDialog(
          `"${lesson?.title || 'Bài học'}" là bài duy nhất của chương "${targetSection?.title || `Chương ${sectionIndex + 1}`}".\n\nChương không được để rỗng, nên xóa bài này sẽ xóa luôn cả chương. Tiếp tục?`
        )
      ) {
        return;
      }

      updateDraftSectionsInPlace(courseDraft.sections.filter((_, index) => index !== sectionIndex));
      return;
    }

    if (!await confirmDialog(`Xóa bài "${lesson?.title || 'Bài học'}"?`)) {
      return;
    }

    const nextSections = courseDraft.sections.map((section, index) =>
      index === sectionIndex
        ? { ...section, lessons: (section.lessons || []).filter((_, current) => current !== lessonIndex) }
        : section
    );

    // Bài đang mở bị xóa → chuyển sang bài liền kề để panel soạn bài không bị
    // trống đột ngột.
    const remaining = nextSections[sectionIndex]?.lessons || [];
    const neighbour = remaining[lessonIndex] || remaining[lessonIndex - 1];
    const focusId = getDraftLessonKey(lesson) === selectedDraftLessonId ? neighbour?.id : selectedDraftLessonId;

    updateDraftSectionsInPlace(nextSections, { focusLessonId: focusId, previewLessonId: focusId });
  }

  function addDraftLessonToSection(sectionIndex) {
    const lessons = courseDraft.sections[sectionIndex]?.lessons;
    addDraftLessonAfter(sectionIndex, Array.isArray(lessons) ? lessons.length - 1 : -1);
  }

  function reorderDraftSections(fromIndex, toIndex) {
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) {
      return;
    }

    const sections = [...courseDraft.sections];
    if (fromIndex >= sections.length || toIndex > sections.length) {
      return;
    }

    const [movedSection] = sections.splice(fromIndex, 1);
    if (!movedSection) {
      return;
    }

    const nextIndex = Math.max(0, Math.min(fromIndex < toIndex ? toIndex - 1 : toIndex, sections.length));
    sections.splice(nextIndex, 0, movedSection);

    updateDraftSectionsInPlace(sections);
  }

  function handleDraftSectionDragStart(event, sectionIndex) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', `section-${sectionIndex}`);
    setDraggedDraftSectionIndex(sectionIndex);
  }

  function handleDraftSectionDragEnd() {
    setDraggedDraftSectionIndex(null);
    setDraftSectionDropTarget(null);
  }

  // Khối chương nhận hai loại kéo: kéo chính nó để đổi thứ tự chương, và kéo một
  // bài học thả vào bất kỳ chỗ trống nào trong chương (đầu đề, viền, khoảng hở
  // giữa các bài) — đây là vùng thả dự phòng, mặc định đưa bài xuống cuối chương.
  // Các pill bài học ở trong đã stopPropagation khi tính được vị trí chèn chính
  // xác, nên handler này chỉ chạy khi con trỏ không trúng bài nào.
  function handleDraftSectionDragOver(event, sectionIndex) {
    if (draggedDraftLessonId) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      scrollDraftLessonStripWhileDragging(event);

      setDraftLessonDropTarget((currentTarget) =>
        currentTarget?.sectionIndex === sectionIndex && currentTarget?.placement === 'end'
          ? currentTarget
          : { sectionIndex, lessonIndex: -1, placement: 'end' }
      );
      return;
    }

    if (draggedDraftSectionIndex === null) {
      return;
    }

    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';

    if (sectionIndex === draggedDraftSectionIndex) {
      setDraftSectionDropTarget(null);
      return;
    }

    const bounds = event.currentTarget.getBoundingClientRect();
    const placement = event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after';
    const nextTarget = { sectionIndex, placement };

    setDraftSectionDropTarget((currentTarget) =>
      currentTarget?.sectionIndex === nextTarget.sectionIndex && currentTarget?.placement === nextTarget.placement
        ? currentTarget
        : nextTarget
    );
  }

  function handleDraftSectionDrop(event, sectionIndex) {
    if (draggedDraftLessonId) {
      event.preventDefault();
      handleDraftLessonDropToEnd(sectionIndex);
      return;
    }

    if (draggedDraftSectionIndex === null) {
      return;
    }

    event.preventDefault();

    const placement =
      draftSectionDropTarget?.sectionIndex === sectionIndex ? draftSectionDropTarget.placement : 'before';
    const insertionIndex = placement === 'after' ? sectionIndex + 1 : sectionIndex;

    reorderDraftSections(draggedDraftSectionIndex, insertionIndex);
    setDraggedDraftSectionIndex(null);
    setDraftSectionDropTarget(null);
  }

  function reorderDraftLesson(sectionIndex, fromIndex, toIndex) {
    if (sectionIndex < 0 || fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) {
      return;
    }

    const nextSections = courseDraft.sections.map((section, currentSectionIndex) => {
      if (currentSectionIndex !== sectionIndex) {
        return section;
      }

      const lessons = Array.isArray(section.lessons) ? [...section.lessons] : [];
      if (fromIndex >= lessons.length || toIndex > lessons.length) {
        return section;
      }

      const [movedLesson] = lessons.splice(fromIndex, 1);
      if (!movedLesson) {
        return section;
      }

      const nextIndex = Math.max(0, Math.min(fromIndex < toIndex ? toIndex - 1 : toIndex, lessons.length));
      lessons.splice(nextIndex, 0, movedLesson);

      return {
        ...section,
        lessons
      };
    });

    updateDraftSectionsInPlace(nextSections);
  }

  // Chuyển một bài sang chương khác. Tách riêng khỏi reorderDraftLesson vì hai
  // mảng lessons là hai mảng khác nhau: không phải bù trừ chỉ số như khi cắt rồi
  // chèn lại trong cùng một mảng.
  function moveDraftLessonToSection(fromSectionIndex, fromLessonIndex, toSectionIndex, insertionIndex) {
    if (fromSectionIndex === toSectionIndex) {
      reorderDraftLesson(fromSectionIndex, fromLessonIndex, insertionIndex);
      return;
    }

    const sourceSection = courseDraft.sections[fromSectionIndex];
    const targetSection = courseDraft.sections[toSectionIndex];
    if (!sourceSection || !targetSection) {
      return;
    }

    const sourceLessons = Array.isArray(sourceSection.lessons) ? [...sourceSection.lessons] : [];
    const [movedLesson] = sourceLessons.splice(fromLessonIndex, 1);
    if (!movedLesson) {
      return;
    }

    const targetLessons = Array.isArray(targetSection.lessons) ? [...targetSection.lessons] : [];
    const nextIndex = Math.max(0, Math.min(insertionIndex, targetLessons.length));

    // Bài học giữ một bản sao tên chương (sectionTitle) để hiển thị/đăng bài,
    // nên đổi chương thì phải viết lại theo tên chương mới.
    targetLessons.splice(nextIndex, 0, {
      ...movedLesson,
      sectionTitle: targetSection.title || movedLesson.sectionTitle
    });

    const nextSections = courseDraft.sections.map((section, index) => {
      if (index === fromSectionIndex) {
        return { ...section, lessons: sourceLessons };
      }

      if (index === toSectionIndex) {
        return { ...section, lessons: targetLessons };
      }

      return section;
    });

    const focusId = movedLesson.id || '';
    updateDraftSectionsInPlace(nextSections, { focusLessonId: focusId, previewLessonId: focusId });
  }

  // Kéo thả bằng chuột không thay được bàn phím: Alt + ↑/↓ trên một bài đang
  // focus sẽ đổi vị trí bài đó trong chương của nó.
  function moveDraftLessonByKeyboard(sectionIndex, lessonIndex, direction) {
    const lessons = courseDraft.sections[sectionIndex]?.lessons || [];
    const targetIndex = lessonIndex + direction;

    if (targetIndex < 0 || targetIndex >= lessons.length) {
      return;
    }

    // reorderDraftLesson nhận toIndex theo hệ "chèn trước phần tử thứ toIndex",
    // nên đi xuống phải cộng thêm 1 mới nhảy qua được bài kế bên.
    reorderDraftLesson(sectionIndex, lessonIndex, direction > 0 ? targetIndex + 1 : targetIndex);
  }

  // Alt + ←/→ : chuyển bài sang chương liền trước/liền sau. Đây là đường bàn phím
  // tương đương với việc kéo bài thả sang chương khác.
  function moveDraftLessonToAdjacentSection(sectionIndex, lessonIndex, direction) {
    const targetSectionIndex = sectionIndex + direction;

    if (targetSectionIndex < 0 || targetSectionIndex >= courseDraft.sections.length) {
      return;
    }

    // Sang chương trước thì rơi xuống cuối chương đó, sang chương sau thì lên
    // đầu — bài học đi tiếp đúng mạch thứ tự đọc của cả khóa.
    const targetLessons = courseDraft.sections[targetSectionIndex]?.lessons || [];
    const insertionIndex = direction > 0 ? 0 : targetLessons.length;

    moveDraftLessonToSection(sectionIndex, lessonIndex, targetSectionIndex, insertionIndex);
  }

  function handleDraftLessonDragStart(event, sectionIndex, lessonIndex, lessonKey) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', lessonKey);
    setDraggedDraftLessonId(lessonKey);
    setSelectedDraftLessonId(lessonKey);
    setStudentPreviewLessonId(lessonKey);
  }

  function handleDraftLessonDragEnd() {
    setDraggedDraftLessonId('');
    setDraftLessonDropTarget(null);
  }

  function scrollDraftLessonStripWhileDragging(event) {
    const strip = importLessonStripRef.current;
    if (!strip) {
      return;
    }

    const bounds = strip.getBoundingClientRect();
    const edgeSize = 72;
    const speed = 14;

    if (event.clientY < bounds.top + edgeSize) {
      strip.scrollBy({ top: -speed, behavior: 'auto' });
    } else if (event.clientY > bounds.bottom - edgeSize) {
      strip.scrollBy({ top: speed, behavior: 'auto' });
    }
  }

  function handleDraftLessonDragOver(event, sectionIndex, lessonIndex, lessonKey) {
    // Đang kéo chương chứ không phải kéo bài: để nguyên cho handler của chương
    // nhận sự kiện nổi bọt lên, không chặn.
    if (!draggedDraftLessonId) {
      return;
    }

    event.preventDefault();
    // Chặn nổi bọt: chương cũng nhận dragover của bài (để thả vào vùng trống),
    // nếu không chặn thì nó sẽ ghi đè vị trí chèn chính xác vừa tính ở đây.
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    scrollDraftLessonStripWhileDragging(event);

    if (draggedDraftLessonId === lessonKey) {
      return;
    }

    const bounds = event.currentTarget.getBoundingClientRect();
    const placement = event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after';
    const nextTarget = { sectionIndex, lessonIndex, placement };

    setDraftLessonDropTarget((currentTarget) =>
      currentTarget?.sectionIndex === nextTarget.sectionIndex &&
      currentTarget?.lessonIndex === nextTarget.lessonIndex &&
      currentTarget?.placement === nextTarget.placement
        ? currentTarget
        : nextTarget
    );
  }

  // sectionIndex ở đây là chương *đích* — có thể khác chương của bài đang kéo,
  // đó chính là trường hợp kéo bài từ chương này sang chương khác.
  function handleDraftLessonDrop(sectionIndex, insertionIndex) {
    if (!draggedDraftLessonId) {
      return;
    }

    const sourceLesson = draftLessons.find((lesson) => getDraftLessonKey(lesson) === draggedDraftLessonId);
    if (!sourceLesson) {
      setDraggedDraftLessonId('');
      setDraftLessonDropTarget(null);
      return;
    }

    moveDraftLessonToSection(sourceLesson.sectionIndex, sourceLesson.lessonIndex, sectionIndex, insertionIndex);
    setDraggedDraftLessonId('');
    setDraftLessonDropTarget(null);
  }

  function handleDraftLessonDropToEnd(sectionIndex) {
    if (!draggedDraftLessonId) {
      return;
    }

    const sourceLesson = draftLessons.find((lesson) => getDraftLessonKey(lesson) === draggedDraftLessonId);
    if (!sourceLesson) {
      setDraggedDraftLessonId('');
      setDraftLessonDropTarget(null);
      return;
    }

    const targetSectionLessons = courseDraft.sections[sectionIndex]?.lessons || [];
    moveDraftLessonToSection(
      sourceLesson.sectionIndex,
      sourceLesson.lessonIndex,
      sectionIndex,
      targetSectionLessons.length
    );
    setDraggedDraftLessonId('');
    setDraftLessonDropTarget(null);
  }

  function persistCourses(nextCourses) {
    setTeacherCourses(nextCourses);
    writeTeacherManagedCourses(teacherId, nextCourses);
  }

  function resetCourseDraft() {
    setEditingCourseId('');
    setCourseDraft(createEmptyCourseDraft());
    setCourseInputMode('manual');
    setManualLessonDraft({ sectionTitle: 'Nội dung chính', lessonsText: '' });
    setImportDriveLink('');
    setImportMessage({ type: '', text: '' });
    setSelectedDraftLessonId('');
    setStudentPreviewLessonId('');
    setDraggedDraftLessonId('');
    setDraftLessonDropTarget(null);
  }

  function openCoursePublisherForNew() {
    if (editingCourseId) {
      resetCourseDraft();
    }
    setCoursePublisherOpen(true);
    setActiveCoursesOpen(false);
  }

  function loadCourseForEditing(courseId) {
    if (!courseId) {
      resetCourseDraft();
      setCoursePublisherOpen(true);
      setActiveCoursesOpen(false);
      return;
    }

    const course = teacherCourses.find((item) => item.id === courseId);
    if (!course) return;

    setEditingCourseId(course.id);
    setActiveCoursesOpen(false);
    setCourseDraft({
      title: course.title || '',
      category: course.category || 'Kỹ năng cốt lõi',
      level: course.level || 'Nền tảng',
      duration: course.duration || '6 tuần',
      lessonsCount: String(course.lessonsCount || 1),
      price: String(course.priceValue ?? normalizeVndAmount(course.price)),
      summary: course.summary || '',
      packageTotalSessions: course.packageTotalSessions ? String(course.packageTotalSessions) : '',
      packageDurationMonths: course.packageDurationMonths ? String(course.packageDurationMonths) : '',
      sections: Array.isArray(course.sections) ? course.sections : []
    });
    setCourseInputMode('excel');
    const firstLesson = flattenDraftLessons(course.sections || [])[0];
    setSelectedDraftLessonId(firstLesson ? getDraftLessonKey(firstLesson) : '');
    setStudentPreviewLessonId(firstLesson ? getDraftLessonKey(firstLesson) : '');
    setImportMessage({ type: 'info', text: `Đang chỉnh sửa "${course.title}".` });
    setCoursePublisherOpen(true);
  }

  function updateDraftLesson(sectionIndex, lessonIndex, patch) {
    setCourseDraft((previous) => {
      const nextSections = previous.sections.map((section, currentSectionIndex) => {
        if (currentSectionIndex !== sectionIndex) return section;

        return {
          ...section,
          lessons: (section.lessons || []).map((lesson, currentLessonIndex) => {
            if (currentLessonIndex !== lessonIndex) return lesson;
            const nextLesson = { ...lesson, ...patch };
            return {
              ...nextLesson,
              questionCount: nextLesson.exercises?.length || nextLesson.questions?.length || nextLesson.questionCount || 0
            };
          })
        };
      });

      return {
        ...previous,
        sections: nextSections
      };
    });
  }

  // Ghi lại danh sách tab của một bài học trong bản nháp. `exercises`/`questions`
  // phẳng được đồng bộ từ mọi tab bài tập để bước đăng khóa học và phần đếm câu
  // hỏi không phải đổi theo.
  function setDraftLessonTabs(sectionIndex, lessonIndex, updateTabs) {
    setCourseDraft((previous) => ({
      ...previous,
      sections: previous.sections.map((section, currentSectionIndex) => {
        if (currentSectionIndex !== sectionIndex) return section;

        return {
          ...section,
          lessons: (section.lessons || []).map((lesson, currentLessonIndex) => {
            if (currentLessonIndex !== lessonIndex) return lesson;

            const nextTabs = updateTabs(buildLessonTabs(lesson), lesson);
            if (!nextTabs) return lesson;

            const flattened = flattenLessonTabExercises(nextTabs);
            const videoTab = getVideoTab(nextTabs);

            return {
              ...lesson,
              tabs: serializeLessonTabs(nextTabs),
              videoUrl: videoTab?.videoUrl || '',
              videoEmbedUrl: videoTab?.videoUrl ? getEmbeddableVideoUrl(videoTab.videoUrl) : '',
              questions: flattened,
              exercises: flattened,
              questionCount: flattened.length
            };
          })
        };
      })
    }));
  }

  // Sửa danh sách câu hỏi của đúng một tab bài tập.
  function setDraftTabQuestions(sectionIndex, lessonIndex, tabId, mapQuestions) {
    setDraftLessonTabs(sectionIndex, lessonIndex, (tabs) =>
      tabs.map((tab) =>
        tab.id === tabId ? { ...tab, exercises: mapQuestions(tab.exercises || [], tab) } : tab
      )
    );
  }

  function addDraftExerciseTab(sectionIndex, lessonIndex) {
    setDraftLessonTabs(sectionIndex, lessonIndex, (tabs) => {
      const nextTab = createExerciseTab(tabs);
      setActiveDraftTabId(nextTab.id);
      return [...tabs, nextTab];
    });
    setImportMessage({ type: 'success', text: 'Đã thêm một tab bài tập cho chủ đề.' });
  }

  function renameDraftTab(sectionIndex, lessonIndex, tabId, title) {
    setDraftLessonTabs(sectionIndex, lessonIndex, (tabs) =>
      tabs.map((tab) => (tab.id === tabId ? { ...tab, title } : tab))
    );
  }

  function deleteDraftTab(sectionIndex, lessonIndex, tabId) {
    setDraftLessonTabs(sectionIndex, lessonIndex, (tabs) => tabs.filter((tab) => tab.id !== tabId));
    setActiveDraftTabId('');
    setImportMessage({ type: 'success', text: 'Đã xóa tab bài tập khỏi chủ đề.' });
  }

  // Đổi chỗ hai tab bài tập, giữ nguyên vị trí tab video.
  function moveDraftTab(sectionIndex, lessonIndex, tabId, direction) {
    setDraftLessonTabs(sectionIndex, lessonIndex, (tabs) => {
      const order = getExerciseTabs(tabs);
      const index = order.findIndex((tab) => tab.id === tabId);
      const target = index + direction;

      if (index < 0 || target < 0 || target >= order.length) return null;

      const reordered = [...order];
      [reordered[index], reordered[target]] = [reordered[target], reordered[index]];

      let cursor = 0;
      return tabs.map((tab) => (tab.kind === 'exercise' ? reordered[cursor++] : tab));
    });
  }

  function updateDraftLessonVideoUrl(sectionIndex, lessonIndex, videoUrl, videoTitle) {
    setDraftLessonTabs(sectionIndex, lessonIndex, (tabs) =>
      tabs.map((tab) => (tab.kind === 'video' ? { ...tab, videoUrl, videoTitle } : tab))
    );
  }

  function updateDraftQuestion(sectionIndex, lessonIndex, tabId, questionIndex, patch) {
    setDraftTabQuestions(sectionIndex, lessonIndex, tabId, (questions) =>
      questions.map((question, currentQuestionIndex) =>
        currentQuestionIndex === questionIndex ? { ...question, ...patch } : question
      )
    );
  }

  function updateDraftQuestionOption(sectionIndex, lessonIndex, tabId, questionIndex, optionIndex, value) {
    setDraftTabQuestions(sectionIndex, lessonIndex, tabId, (questions) =>
      questions.map((question, currentQuestionIndex) => {
        if (currentQuestionIndex !== questionIndex) return question;

        return {
          ...question,
          options: (question.options || []).map((option, currentOptionIndex) =>
            currentOptionIndex === optionIndex ? { ...option, text: value } : option
          )
        };
      })
    );
  }

  function createDraftLessonQuestion(lesson, index = 0) {
    return {
      id: `${lesson?.id || 'lesson'}-manual-question-${Date.now()}-${index}`,
      number: String(index + 1),
      prompt: '',
      options: DRAFT_OPTION_LABELS.map((label) => ({ label, text: '' })),
      answer: 'A',
      correctAnswer: 'A',
      note: ''
    };
  }

  // Thêm câu hỏi vào một tab bài tập. Chủ đề chưa có tab nào thì tự tạo tab đầu
  // tiên rồi đổ câu hỏi vào đó, để nhập Excel trên bài học mới vẫn chạy.
  function appendDraftLessonQuestions(sectionIndex, lessonIndex, tabId, questionsToAdd = []) {
    let createdTabId = '';

    setDraftLessonTabs(sectionIndex, lessonIndex, (tabs, lesson) => {
      let nextTabs = tabs;
      let targetId = tabId && tabs.some((tab) => tab.id === tabId) ? tabId : getExerciseTabs(tabs)[0]?.id || '';

      if (!targetId) {
        const nextTab = createExerciseTab(tabs);
        nextTabs = [...tabs, nextTab];
        targetId = nextTab.id;
        createdTabId = nextTab.id;
      }

      return nextTabs.map((tab) => {
        if (tab.id !== targetId) return tab;

        const questions = Array.isArray(tab.exercises) ? tab.exercises : [];

        return {
          ...tab,
          exercises: [
            ...questions,
            ...questionsToAdd.map((question, questionIndex) => ({
              ...question,
              id: question.id || `${lesson.id || 'lesson'}-question-${Date.now()}-${questionIndex}`,
              number: String(questions.length + questionIndex + 1),
              options:
                Array.isArray(question.options) && question.options.length
                  ? question.options.map((option, optionIndex) => ({
                      label: option.label || DRAFT_OPTION_LABELS[optionIndex] || String(optionIndex + 1),
                      text: option.text || option.value || ''
                    }))
                  : DRAFT_OPTION_LABELS.map((label) => ({ label, text: '' })),
              // Để trống khi file nhập không có đáp án — ép về 'A' sẽ chấm sai
              // âm thầm cho cả bộ đề vừa nhập.
              answer: question.correctAnswer || question.answer || '',
              correctAnswer: question.correctAnswer || question.answer || '',
              note: question.note || question.explanation || ''
            }))
          ]
        };
      });
    });

    if (createdTabId) {
      setActiveDraftTabId(createdTabId);
    }
  }

  function addDraftLessonQuestion(sectionIndex, lessonIndex, tabId) {
    const lesson = courseDraft.sections[sectionIndex]?.lessons?.[lessonIndex];
    const tabs = buildLessonTabs(lesson);
    const targetTab = getExerciseTabs(tabs).find((tab) => tab.id === tabId) || getExerciseTabs(tabs)[0];
    const questionCount = Array.isArray(targetTab?.exercises) ? targetTab.exercises.length : 0;

    appendDraftLessonQuestions(sectionIndex, lessonIndex, tabId, [
      createDraftLessonQuestion(lesson, questionCount)
    ]);
    setImportMessage({ type: 'success', text: 'Đã thêm một câu hỏi thủ công cho tab bài tập.' });
  }

  function deleteDraftQuestion(sectionIndex, lessonIndex, tabId, questionIndex) {
    setDraftTabQuestions(sectionIndex, lessonIndex, tabId, (questions) =>
      questions
        .filter((_, currentQuestionIndex) => currentQuestionIndex !== questionIndex)
        .map((question, currentQuestionIndex) => ({
          ...question,
          number: String(currentQuestionIndex + 1)
        }))
    );
    setImportMessage({ type: 'success', text: 'Đã xóa câu hỏi khỏi tab bài tập.' });
  }

  async function handleDraftLessonQuestionFile(sectionIndex, lessonIndex, tabId, file) {
    if (!file) return;

    try {
      if (!/\.(xls|xlsx)$/i.test(file.name)) {
        setImportMessage({ type: 'error', text: 'Vui lòng chọn file Excel .xls hoặc .xlsx cho bài tập.' });
        return;
      }

      const questions = await parseExcelQuestionFile(file);
      if (!questions.length) {
        setImportMessage({ type: 'error', text: 'File Excel chưa có câu hỏi hợp lệ cho bài tập dưới video.' });
        return;
      }

      appendDraftLessonQuestions(sectionIndex, lessonIndex, tabId, questions);

      // Cảnh báo ngay tại chỗ nhập: file thiếu cột đáp án / cột lựa chọn thì
      // câu vẫn vào tab nhưng học viên không làm được, trước đây không báo gì.
      const missingAnswer = questions.filter((question) => !String(question.correctAnswer || '').trim()).length;
      const missingOptions = questions.filter(
        (question) => !(question.options || []).some((option) => String(option.text || '').trim())
      ).length;
      const warnings = [
        missingOptions ? `${missingOptions} câu chưa có nội dung lựa chọn (kiểm tra cột A/B/C/D hoặc "Lựa chọn A"...)` : '',
        missingAnswer ? `${missingAnswer} câu chưa có đáp án đúng (kiểm tra cột "Đáp án")` : ''
      ].filter(Boolean);

      setImportMessage({
        type: warnings.length ? 'error' : 'success',
        text: `Đã thêm ${questions.length} câu hỏi từ ${file.name} vào tab bài tập.${
          warnings.length ? ` ⚠️ ${warnings.join(' · ')}.` : ''
        }`
      });
    } catch {
      setImportMessage({ type: 'error', text: 'Không thể đọc file Excel bài tập. Hãy kiểm tra lại cấu trúc file.' });
    }
  }

  async function handleDraftLessonAsset(sectionIndex, lessonIndex, type, file) {
    if (!file) return;
    const isAudio = type === 'audio';
    const isImage = type === 'image';

    if (isAudio && !file.type.startsWith('audio/')) {
      setImportMessage({ type: 'error', text: 'File nghe phải là định dạng audio.' });
      return;
    }

    if (isImage && !file.type.startsWith('image/')) {
      setImportMessage({ type: 'error', text: 'Ảnh minh họa phải là định dạng ảnh.' });
      return;
    }

    if (isImage) {
      const validationError = validateImageFile(file);
      if (validationError) {
        setImportMessage({ type: 'error', text: validationError });
        return;
      }

      // Cùng lý do với file nghe: đọc thành data: URL là nhét cả tấm ảnh dạng
      // base64 vào `lessons.content`, phình DB và bắt mọi học viên tải kèm.
      setImportMessage({ type: 'info', text: `Đang tải "${file.name}" lên...` });

      const lessonForImage = courseDraft.sections[sectionIndex]?.lessons?.[lessonIndex];
      const uploadedImage = await uploadLessonImage(
        file,
        lessonForImage?.databaseId || lessonForImage?.id || ''
      );

      if (!uploadedImage?.url) {
        setImportMessage({
          type: 'error',
          text: 'Không tải được ảnh lên. Kiểm tra mạng rồi thử lại — nếu vẫn lỗi, hãy báo quản trị viên.'
        });
        return;
      }

      updateDraftLesson(sectionIndex, lessonIndex, {
        imageName: file.name,
        imageUrl: uploadedImage.url
      });
      setImportMessage({ type: 'success', text: 'Đã thêm ảnh minh họa cho bài học.' });

      return;
    }

    const audioError = validateAudioFile(file);
    if (audioError) {
      setImportMessage({ type: 'error', text: audioError });
      return;
    }

    // Phải upload lên Storage. URL.createObjectURL() chỉ sống trong đúng tab
    // đang mở, nên link blob: được đăng lên Supabase là link chết với mọi học
    // viên — và chết với cả giáo viên ngay sau khi tải lại trang.
    setImportMessage({ type: 'info', text: `Đang tải "${file.name}" lên...` });

    const lesson = courseDraft.sections[sectionIndex]?.lessons?.[lessonIndex];
    const uploaded = await uploadLessonAudio(file, lesson?.databaseId || lesson?.id || '');

    if (!uploaded?.url) {
      setImportMessage({
        type: 'error',
        text: 'Không tải được file nghe lên. Kiểm tra mạng rồi thử lại — nếu vẫn lỗi, hãy báo quản trị viên.'
      });
      return;
    }

    updateDraftLesson(sectionIndex, lessonIndex, {
      audioName: file.name,
      audioUrl: uploaded.url
    });
    setImportMessage({ type: 'success', text: 'Đã thêm file nghe cho bài học.' });
  }

  async function handleImportFile(file) {
    if (!file) return;
    setImportMessage({ type: '', text: '' });

    try {
      if (!/\.(xls|xlsx)$/i.test(file.name)) {
        setImportMessage({ type: 'error', text: 'Vui lòng chọn đúng file Excel .xls hoặc .xlsx.' });
        return;
      }

      const sections = await parseExcelCourseFile(file);
      if (!sections.length) {
        setImportMessage({ type: 'error', text: 'File Excel không có bài học hợp lệ. Kiểm tra các cột Tên bài, Bài, Dạng bài, Câu.' });
        return;
      }
      updateDraftSections(sections);
      if (!courseDraft.title.trim()) {
        setCourseDraft((previous) => ({
          ...previous,
          title: file.name.replace(/\.[^/.]+$/, ''),
          lessonsCount: sections.reduce((count, section) => count + ((section.lessons || []).length), 0) || previous.lessonsCount,
          summary: previous.summary || ''
        }));
      }
      const lessonsCount = sections.reduce((count, section) => count + ((section.lessons || []).length), 0);
      const questionsCount = sections.reduce(
        (count, section) => count + (section.lessons || []).reduce((lessonCount, lesson) => lessonCount + (lesson.questionCount || 0), 0),
        0
      );
      setImportMessage({ type: 'success', text: `Đã đọc ${sections.length} chủ đề, ${lessonsCount} bài học và ${questionsCount} câu từ ${file.name}.` });
    } catch (error) {
      setImportMessage({ type: 'error', text: 'Không thể đọc tệp nhập. Vui lòng thử lại.' });
    }
  }

  function handleImportDriveLink() {
    const rows = importDriveLink
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    if (!rows.length) {
      setImportMessage({ type: 'error', text: 'Hãy nhập ít nhất một link video Google Drive.' });
      return;
    }

    const sections = [];
    let currentSection = { title: 'Video bài giảng', lessons: [] };
    const now = Date.now();
    let globalLessonIndex = 0;

    for (const row of rows) {
      if (row.includes('drive.google.com') || row.includes('|')) {
        const parts = row.split('|').map((part) => part.trim()).filter(Boolean);
        const rawUrl = parts.length > 1 ? parts[parts.length - 1] : parts[0];
        const title = parts.length > 1 ? parts.slice(0, -1).join(' | ') : `Bài ${globalLessonIndex + 1}`;
        
        const invalidIssue = getVideoEmbedIssue(rawUrl);
        if (invalidIssue) {
          setImportMessage({ type: 'error', text: invalidIssue });
          return;
        }

        currentSection.lessons.push({
          id: `drive-video-lesson-${now}-${globalLessonIndex}`,
          title,
          lessonNumber: String(globalLessonIndex + 1),
          exerciseType: 'Video bài giảng',
          status: 'active',
          note: `${title} · Video Google Drive`,
          videoTitle: title,
          videoUrl: rawUrl,
          videoEmbedUrl: getEmbeddableVideoUrl(rawUrl),
          questionCount: 0,
          questions: [],
          exercises: []
        });
        globalLessonIndex++;
      } else {
        // Chỉ giữ chương đã gom được bài. Hai dòng tiêu đề liền nhau sẽ sinh ra
        // một chương rỗng — trình soạn không cho phép chương rỗng nên bỏ luôn
        // thay vì đẩy sang màn Confirm rồi chặn ở bước đăng.
        if (currentSection.lessons.length > 0) {
          sections.push(currentSection);
        }
        currentSection = { title: row, lessons: [] };
      }
    }

    if (currentSection.lessons.length > 0) {
      sections.push(currentSection);
    }

    if (!sections.length) {
      setImportMessage({
        type: 'error',
        text: 'Không tìm thấy dòng nào chứa link Google Drive. Mỗi bài học cần một dòng có link, dòng không có link sẽ thành tên chương.'
      });
      return;
    }

    updateDraftSections(sections);
    if (!courseDraft.title.trim()) {
      setCourseDraft((previous) => ({
        ...previous,
        title: 'Khóa học video từ Drive',
        lessonsCount: sections.reduce((count, section) => count + ((section.lessons || []).length), 0) || previous.lessonsCount,
        summary: previous.summary || 'Khóa học gồm các video bài giảng được nhúng từ Google Drive.'
      }));
    }
    setImportMessage({ type: 'success', text: `Đã tạo ${sections.length} chương và ${globalLessonIndex} bài học video từ Google Drive.` });
  }

  function handleCreateManualLessons() {
    const lessonLines = manualLessonDraft.lessonsText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    if (!lessonLines.length) {
      setImportMessage({ type: 'error', text: 'Hãy nhập ít nhất 1 bài học, mỗi bài trên một dòng.' });
      return;
    }

    const sections = [
      {
        title: manualLessonDraft.sectionTitle.trim() || 'Nội dung chính',
        lessons: lessonLines.map((title, index) => ({
          id: `manual-lesson-${Date.now()}-${index}`,
          title,
          lessonNumber: String(index + 1),
          exerciseType: 'Nhập thủ công',
          status: 'active',
          note: `Bài ${index + 1} · Nhập thủ công`,
          questionCount: 0,
          questions: [],
          exercises: []
        }))
      }
    ];

    updateDraftSections(sections);
    setImportMessage({ type: 'success', text: `Đã tạo ${lessonLines.length} bài học thủ công để xem trước.` });
  }

  async function handleBannerChange(event) {
    const file = event.target.files?.[0];
    if (!file) return;

    const errorMsg = validateImageFile(file);
    if (errorMsg) {
      setBannerUploadError(errorMsg);
      return;
    }

    setBannerUploadError('');
    setUploadingBanner(true);
    try {
      const courseId = editingCourseId || '';
      const result = await uploadCourseImage(file, courseId);
      
      if (result?.url) {
        updateDraft('bannerUrl', result.url);
      } else {
        setBannerUploadError('Không tải được ảnh lên. Kiểm tra mạng rồi thử lại — nếu vẫn lỗi, hãy báo quản trị viên.');
      }
    } catch (err) {
      setBannerUploadError('Đã xảy ra lỗi khi tải ảnh.');
    } finally {
      setUploadingBanner(false);
    }
  }

  async function handlePublishCourse(event) {
    event.preventDefault();
    setMessage({ type: '', text: '' });

    if (!courseDraft.title.trim()) {
      setMessage({ type: 'error', text: 'Hãy nhập tên khóa học trước khi đăng.' });
      return;
    }

    if (!draftLessons.length) {
      setMessage({ type: 'error', text: 'Hãy tạo bài học bằng Drive, Excel hoặc nhập thủ công trước khi đăng.' });
      return;
    }

    // Lưới an toàn cuối cùng cho quy ước "không để chương rỗng": bản nháp cũ khôi
    // phục từ localStorage có thể còn chương trắng từ trước khi có ràng buộc này.
    const emptySectionNames = courseDraft.sections
      .map((section, index) => ((section.lessons || []).length ? '' : section.title || `Chương ${index + 1}`))
      .filter(Boolean);

    if (emptySectionNames.length) {
      setMessage({
        type: 'error',
        text: `${emptySectionNames.map((name) => `"${name}"`).join(', ')} chưa có bài học nào. Hãy thêm ít nhất 1 bài cho mỗi chương hoặc xóa chương trống trước khi đăng.`
      });
      return;
    }

    setSaving(true);
    try {
      const existingCourse = teacherCourses.find((course) => course.id === editingCourseId);
      const slug = createCourseSlug(courseDraft.title);
      const nextCourse = normalizeManagedCourse({
        ...(existingCourse || {}),
        id: existingCourse?.id || `${slug}-${Date.now()}`,
        ...courseDraft,
        lessonsCount: Number(courseDraft.lessonsCount) || 1,
        price: normalizeVndAmount(courseDraft.price),
        status: 'published',
        publishedAt: existingCourse ? 'Vừa cập nhật' : 'Vừa đăng'
      });

      const savedCourseRecord = await saveCourseToSupabase(nextCourse, {
        teacherId: auth.user?.id || null,
        accessToken: auth.session?.access_token
      });
      const persistedSections = Array.isArray(savedCourseRecord?.sections)
        ? savedCourseRecord.sections
        : nextCourse.sections;
      const persistedLessonsCount = persistedSections.reduce(
        (count, section) => count + ((section.lessons || []).length),
        0
      );
      const persistedCourse = {
        ...nextCourse,
        databaseId: savedCourseRecord?.id || nextCourse.databaseId || nextCourse.id,
        id: savedCourseRecord?.slug || nextCourse.id,
        slug: savedCourseRecord?.slug || nextCourse.slug,
        title: savedCourseRecord?.title || nextCourse.title,
        summary: savedCourseRecord?.description || nextCourse.summary,
        priceValue: Number(savedCourseRecord?.price ?? nextCourse.priceValue ?? 0),
        price: formatVnd(Number(savedCourseRecord?.price ?? nextCourse.priceValue ?? 0)),
        status: savedCourseRecord?.status || nextCourse.status,
        instructor: auth.user?.user_metadata?.full_name || nextCourse.instructor,
        lessonsCount: persistedLessonsCount || nextCourse.lessonsCount,
        packageTotalSessions: savedCourseRecord?.package_total_sessions ?? nextCourse.packageTotalSessions ?? null,
        packageDurationMonths: savedCourseRecord?.package_duration_months ?? nextCourse.packageDurationMonths ?? null,
        sections: persistedSections
      };

      const nextCourses = existingCourse
        ? teacherCourses.map((course) => (course.id === existingCourse.id ? persistedCourse : course))
        : [persistedCourse, ...teacherCourses];
      persistCourses(nextCourses);
      if (existingCourse) {
        setCourseDraft((previous) => ({
          ...previous,
          lessonsCount: String(persistedCourse.lessonsCount)
        }));
        setMessage({ type: 'success', text: `Đã cập nhật khóa học "${persistedCourse.title}" thành công.` });
      } else {
        setCourseDraft(createEmptyCourseDraft());
        setManualLessonDraft({ sectionTitle: 'Nội dung chính', lessonsText: '' });
        setImportDriveLink('');
        setImportMessage({ type: '', text: '' });
        setSelectedDraftLessonId('');
        setStudentPreviewLessonId('');
        setMessage({ type: 'success', text: `Đã đăng khóa học "${persistedCourse.title}" thành công.` });
      }
      setCoursePublisherOpen(false);
    } catch (error) {
      console.error('[handlePublishCourse]', error);
      setMessage({ type: 'error', text: toFriendlyError(error, 'Chưa lưu được khóa học. Vui lòng thử lại.') });
    } finally {
      setSaving(false);
    }
  }

  // Ẩn/công khai phải ghi lên Supabase: trước đây chỉ đổi trong localStorage nên
  // nhãn ở dashboard đổi mà học viên vẫn thấy khóa y như cũ.
  async function toggleCourseStatus(courseId) {
    const course = teacherCourses.find((item) => item.id === courseId);
    if (!course) return;

    const nextStatus = course.status === 'published' ? 'hidden' : 'published';

    try {
      await setCourseStatusInSupabase(course, nextStatus);
    } catch (error) {
      setMessage({
        type: 'error',
        text: toFriendlyError(error, `Không thể đổi trạng thái khóa "${course.title}".`)
      });
      return;
    }

    persistCourses(
      teacherCourses.map((item) => (item.id === courseId ? { ...item, status: nextStatus } : item))
    );
    setMessage({
      type: 'success',
      text:
        nextStatus === 'published'
          ? `Đã công khai khóa "${course.title}".`
          : `Đã ẩn khóa "${course.title}" khỏi học viên.`
    });
  }

  // Xóa cũng vậy: chỉ gỡ khỏi cache local thì khóa vẫn nằm trên Supabase, học
  // viên vẫn mua và học được, và lần tải lại sau nó hiện về như cũ.
  async function deleteTeacherCourse(courseId) {
    const course = teacherCourses.find((item) => item.id === courseId);
    if (!course) return;

    const confirmed = await confirmDialog(
      `Xóa khóa học "${course.title}"? Khóa sẽ bị gỡ khỏi hệ thống, kể cả với học viên đang học. Không hoàn tác được.`
    );
    if (!confirmed) return;

    try {
      await deleteCourseFromSupabase(course);
    } catch (error) {
      setMessage({
        type: 'error',
        text: toFriendlyError(error, `Không thể xóa khóa "${course.title}" khỏi hệ thống.`)
      });
      return;
    }

    const nextCourses = teacherCourses.filter((item) => item.id !== courseId);
    persistCourses(nextCourses);
    if (editingCourseId === courseId) {
      resetCourseDraft();
    }
    if (expandedCourseId === courseId) {
      setExpandedCourseId('');
    }
    setMessage({ type: 'success', text: `Đã xóa khóa học "${course.title}".` });
  }

  return (
    <DashboardShell
      title="Bảng điều khiển giảng viên"
      description="Đăng khóa học, theo dõi học sinh đang học từng khóa, tiến độ hoàn thành và hiệu quả học tập."
      metrics={metrics}
      loading={loading}
    >
      <section className="section teacher-course-dashboard">
        <div
          className={`teacher-console-layout ${
            teacherSection === 'khoa-hoc' ? '' : 'teacher-console-layout--single'
          }`}
        >
          <aside className="content-card content-card--enterprise teacher-console-rail">
            <div className="teacher-console-identity">
              {/* Nhãn cũ ghi "Admin Hub" ngay trên bảng của giảng viên. */}
              <strong>{auth.user?.user_metadata?.full_name || 'Giảng viên'}</strong>
              <span>Bảng điều khiển giảng viên</span>
            </div>

            <button
              type="button"
              className="button teacher-console-primary"
              onClick={() => {
                setTeacherSection('khoa-hoc');
                openCoursePublisherForNew();
              }}
            >
              Đăng khóa học mới
            </button>

            {coursePublisherOpen && teacherSection === 'khoa-hoc' ? (
              <button type="button" className="button-ghost teacher-console-secondary" onClick={() => setCoursePublisherOpen(false)}>
                Ẩn form
              </button>
            ) : null}

            {message.text && !coursePublisherOpen ? (
              <div
                role={message.type === 'success' ? 'status' : 'alert'}
                className={`auth-message teacher-action-feedback ${message.type === 'success' ? 'auth-message--success' : ''}`}
              >
                {message.text}
              </div>
            ) : null}

            <DashboardSectionNav
              sections={teacherSections}
              activeId={teacherSection}
              onSelect={setTeacherSection}
              label="Mục bảng điều khiển giảng viên"
            />

            {/* Công tắc riêng của mục "Soạn khóa học" nên đứng ngay dưới danh
                sách mục; link rời trang xuống cuối cùng. */}
            {teacherSection === 'khoa-hoc' ? (
              <button
                type="button"
                className={`button-ghost teacher-console-secondary ${activeCoursesOpen ? 'is-active' : ''}`}
                onClick={() => setActiveCoursesOpen((isOpen) => !isOpen)}
                aria-pressed={activeCoursesOpen}
              >
                {activeCoursesOpen ? 'Ẩn danh sách khóa' : 'Hiện danh sách khóa'}
              </button>
            ) : null}

            {/* Tiến độ học sinh là một trang riêng, nên để đúng dạng link — bấm
                vào đây rời khỏi bảng điều khiển chứ không đổi mục tại chỗ. */}
            <Link className="button-ghost teacher-console-secondary" to="/student-progress">
              Tiến độ học sinh →
            </Link>
          </aside>

          <div className="teacher-console-main">
          {teacherSection === 'tong-quan' || (teacherSection === 'khoa-hoc' && activeCoursesOpen) ? (
          <div
            className={`content-card content-card--enterprise teacher-course-overview teacher-course-overview--compact ${
              teacherSection === 'tong-quan' ? 'teacher-course-overview--full' : ''
            }`}
          >
            <div className="section-head teacher-course-overview__head">
              <div>
                <span className="eyebrow">Khóa đã đăng</span>
                <h2>Khóa đang vận hành</h2>
              </div>
              <span className="pill">{publishedCount} công khai</span>
            </div>

            <div className="teacher-course-list">
              {courseStatsPagination.pageItems.length ? courseStatsPagination.pageItems.map((course) => {
                const isExpanded = expandedCourseId === course.id;

                return (
                  <button
                    key={course.id}
                    type="button"
                    className={`teacher-course-chip ${isExpanded ? 'is-active' : ''}`}
                    onClick={() => setExpandedCourseId((currentId) => (currentId === course.id ? '' : course.id))}
                    aria-expanded={isExpanded}
                  >
                    <span>{course.category}</span>
                    <strong>{course.title}</strong>
                    <small>
                      {course.status === 'published' ? 'Công khai' : 'Đang ẩn'} · {course.lessonsCount} bài
                    </small>
                  </button>
                );
              }) : (
                <p className="empty-state">Chưa có khóa học nào. Bấm “Đăng khóa học mới” để tạo khóa đầu tiên.</p>
              )}
            </div>

            {expandedCourse ? (
              <article className="teacher-course-detail-row">
                <div className="teacher-course-detail-row__main">
                  <span className="eyebrow">{expandedCourse.category}</span>
                  <h3>{expandedCourse.title}</h3>
                  <p>{expandedCourse.summary || 'Khóa học chưa có mô tả.'}</p>
                </div>

                <div className="teacher-course-detail-row__meta">
                  <span>{expandedCourse.level}</span>
                  <span>{expandedCourse.duration}</span>
                  <span>{expandedCourse.price}</span>
                  <span>{expandedCourse.studentsCount} học sinh</span>
                  <span>{expandedCourse.averageProgress}% tiến độ</span>
                  <span>{expandedCourse.averageScore}% hiệu quả</span>
                </div>

                <div className="teacher-course-detail-row__actions">
                  <button type="button" className="button-ghost" onClick={() => loadCourseForEditing(expandedCourse.id)}>
                    Sửa khóa
                  </button>
                  <Link className="button-ghost" to={`/student-progress?course=${encodeURIComponent(expandedCourse.id)}`}>
                    Xem tiến độ
                  </Link>
                  <button type="button" className="button-ghost" onClick={() => toggleCourseStatus(expandedCourse.id)}>
                    {expandedCourse.status === 'published' ? 'Ẩn khóa' : 'Mở lại'}
                  </button>
                  <button type="button" className="button-ghost danger" onClick={() => deleteTeacherCourse(expandedCourse.id)}>
                  Xóa khóa
                </button>
              </div>
            </article>
            ) : null}

            <PaginationControls {...courseStatsPagination} label="khóa học" />
          </div>
          ) : null}

        {teacherSection === 'khoa-hoc' && !coursePublisherOpen ? (
          <div className="content-card content-card--enterprise teacher-course-publisher teacher-console-empty">
            <span className="eyebrow">Soạn khóa học</span>
            <h2>Chọn một khóa để sửa, hoặc tạo khóa mới</h2>
            <p>
              Bấm <strong>Đăng khóa học mới</strong> ở cột trái để bắt đầu từ đầu, hoặc mở{' '}
              <strong>Hiện danh sách khóa</strong> rồi chọn khóa cần chỉnh sửa.
            </p>
            <button type="button" className="button" onClick={openCoursePublisherForNew}>
              Đăng khóa học mới
            </button>
          </div>
        ) : null}

        {teacherSection === 'khoa-hoc' && coursePublisherOpen ? (
        <form
          className={`content-card content-card--enterprise dashboard-form teacher-course-publisher ${activeCoursesOpen ? 'teacher-course-publisher--with-course-panel' : ''}`}
          onSubmit={handlePublishCourse}
        >
          <div className="section-head">
            <div>
              <span className="eyebrow">Quản lý khóa học</span>
              <h2>{editingCourseId ? 'Chỉnh sửa khóa học' : 'Đăng khóa học mới'}</h2>
            </div>
            <div className="teacher-course-form-actions">
              <span className="pill">{loading ? 'Đang tải' : `${teacherCourses.length} khóa`}</span>
              <button type="button" className="button-ghost" onClick={() => setCoursePublisherOpen(false)}>
                Ẩn form
              </button>
            </div>
          </div>

          {teacherCourses.length ? (
            <div className="teacher-edit-bar">
              <label>
                <span>Khóa đang sửa</span>
                <select value={editingCourseId} onChange={(event) => loadCourseForEditing(event.target.value)}>
                  <option value="">Tạo khóa mới</option>
                  {teacherCourses.map((course) => (
                    <option key={course.id} value={course.id}>
                      {course.title}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" className="button-ghost" onClick={resetCourseDraft}>
                Tạo mới
              </button>
            </div>
          ) : null}

          <div className="import-stepper">
            {importSteps.map((step) => (
              <span key={step.label} className={step.done ? 'import-step is-done' : 'import-step'}>
                {step.label}
                {step.optional ? ' nếu có' : ''}
              </span>
            ))}
          </div>

          <div className="dashboard-form__grid">
            <label className="auth-field">
              <span>Tên khóa học</span>
              <input
                value={courseDraft.title}
                onChange={(event) => updateDraft('title', event.target.value)}
                placeholder="Ví dụ: Tiếng Anh giao tiếp nền tảng"
              />
            </label>

            <label className="auth-field">
              <span>Nhóm nội dung</span>
              <select value={courseDraft.category} onChange={(event) => updateDraft('category', event.target.value)}>
                <option>Kỹ năng cốt lõi</option>
                <option>Giao tiếp</option>
                <option>Công sở</option>
                <option>Luyện thi</option>
              </select>
            </label>

            <label className="auth-field">
              <span>Trình độ</span>
              <select value={courseDraft.level} onChange={(event) => updateDraft('level', event.target.value)}>
                <option>Nền tảng</option>
                <option>Trung cấp</option>
                <option>Nâng cao</option>
              </select>
            </label>

            <label className="auth-field">
              <span>Thời lượng</span>
              <input
                value={courseDraft.duration}
                onChange={(event) => updateDraft('duration', event.target.value)}
                placeholder="6 tuần"
              />
            </label>

            <label className="auth-field">
              <span>Số bài học</span>
              <input
                type="number"
                min="1"
                value={courseDraft.lessonsCount}
                onChange={(event) => updateDraft('lessonsCount', event.target.value)}
              />
            </label>

            <label className="auth-field">
              <span>Giá bán VND</span>
              <input
                type="number"
                min="0"
                step="1000"
                value={courseDraft.price}
                onChange={(event) => updateDraft('price', event.target.value)}
              />
            </label>

            <label className="auth-field">
              <span>Tổng số buổi trong gói</span>
              <input
                type="number"
                min="1"
                placeholder="Để trống nếu không giới hạn"
                value={courseDraft.packageTotalSessions}
                onChange={(event) => updateDraft('packageTotalSessions', event.target.value)}
              />
              <small className="field-hint">
                Dùng để tính "buổi đã học / còn lại" ở trang Tiến độ học sinh — đếm tự động theo số bài học học sinh đã hoàn thành.
              </small>
            </label>

            <label className="auth-field">
              <span>Thời hạn gói (tháng)</span>
              <input
                type="number"
                min="1"
                placeholder="Để trống nếu không giới hạn"
                value={courseDraft.packageDurationMonths}
                onChange={(event) => updateDraft('packageDurationMonths', event.target.value)}
              />
              <small className="field-hint">
                Tính từ ngày học sinh mua/gia hạn khóa gần nhất. Dùng để cảnh báo sắp hết hạn cho telesale.
              </small>
            </label>

            <label className="auth-field auth-field--full">
              <span>Mô tả khóa học</span>
              <textarea
                rows="4"
                value={courseDraft.summary}
                onChange={(event) => updateDraft('summary', event.target.value)}
                placeholder="Mục tiêu, lộ trình và kết quả học viên đạt được sau khóa..."
              />
            </label>

            <label className="auth-field auth-field--full">
              <span>Ảnh đại diện (Banner)</span>
              <input
                type="file"
                accept="image/jpeg, image/png, image/webp, image/gif"
                onChange={handleBannerChange}
                disabled={uploadingBanner}
              />
              {uploadingBanner && <span className="upload-progress">Đang tải ảnh lên...</span>}
              {bannerUploadError && <span className="error-message" style={{ color: 'var(--error)' }}>{bannerUploadError}</span>}
              {courseDraft.bannerUrl && (
                <div style={{ marginTop: '0.5rem' }}>
                  <img
                    src={supabaseImageUrl(courseDraft.bannerUrl, { width: 800 })}
                    onError={handleRemoteImageError(courseDraft.bannerUrl)}
                    alt="Banner Preview"
                    loading="lazy"
                    decoding="async"
                    style={{ width: '100%', maxHeight: '200px', objectFit: 'cover', borderRadius: 'var(--radius)' }}
                  />
                </div>
              )}
            </label>

            <div className="auth-field auth-field--full">
              <span>Cách tạo nội dung</span>
              <div className="course-source-selector" role="radiogroup" aria-label="Cách tạo khóa học">
                {[
                  { id: 'drive', label: 'Google Drive' },
                  { id: 'excel', label: 'Excel' },
                  { id: 'manual', label: 'Nhập thủ công' }
                ].map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    className={`answer-pill marketplace-filter-pill ${courseInputMode === option.id ? 'is-active' : ''}`}
                    onClick={() => {
                      setCourseInputMode(option.id);
                      setImportMessage({ type: '', text: '' });
                    }}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            {courseInputMode === 'excel' ? (
              <label className="auth-field auth-field--full">
                <span>Nhập khóa học bằng Excel</span>
                <input
                  type="file"
                  accept=".xls,.xlsx"
                  onChange={(event) => handleImportFile(event.target.files?.[0])}
                />
                <small className="field-hint">Mỗi dòng Excel sẽ được tự động tạo thành một bài học để giảng viên xem trước.</small>
              </label>
            ) : null}

            {courseInputMode === 'drive' ? (
              <label className="auth-field auth-field--full">
                <span>Danh sách video Google Drive</span>
                <div className="field-with-button" style={{ flexDirection: 'column', gap: '0.5rem', alignItems: 'flex-start' }}>
                  <textarea
                    rows="6"
                    value={importDriveLink}
                    onChange={(event) => setImportDriveLink(event.target.value)}
                    placeholder={'Chương 1: Mở đầu\nBài 1 | https://drive.google.com/file/d/.../view\nBài 2 | https://drive.google.com/file/d/.../view\nChương 2: Tăng tốc\nBài 3 | https://drive.google.com/file/d/.../view'}
                    style={{ width: '100%' }}
                  />
                  <button type="button" className="button" onClick={handleImportDriveLink}>
                    Tạo danh sách & Chương
                  </button>
                </div>
                <small className="field-hint">
                  Mỗi dòng chứa link Google Drive sẽ tạo thành 1 Bài học. Những dòng không chứa link sẽ tự động tạo thành <strong>Chương mới</strong> chứa các bài học bên dưới nó. (Nhớ mở quyền Viewer cho link Drive)
                </small>
              </label>
            ) : null}

            {courseInputMode === 'manual' ? (
              <div className="auth-field auth-field--full">
                <span>Nhập bài học thủ công</span>
                <input
                  value={manualLessonDraft.sectionTitle}
                  onChange={(event) => setManualLessonDraft((previous) => ({ ...previous, sectionTitle: event.target.value }))}
                  placeholder="Tên chương"
                />
                <textarea
                  rows="5"
                  value={manualLessonDraft.lessonsText}
                  onChange={(event) => setManualLessonDraft((previous) => ({ ...previous, lessonsText: event.target.value }))}
                  placeholder={'Bài 1. Giới thiệu\nBài 2. Luyện tập\nBài 3. Kiểm tra'}
                />
                <button type="button" className="button-ghost" onClick={handleCreateManualLessons}>
                  Tạo bài học
                </button>
              </div>
            ) : null}
          </div>

          {importMessage.text ? (
            <div
              role={importMessage.type === 'error' ? 'alert' : 'status'}
              className={`auth-message ${importMessage.type === 'success' ? 'auth-message--success' : importMessage.type === 'error' ? 'auth-message--error' : 'auth-message--info'}`}
            >
              {importMessage.text}
            </div>
          ) : null}

          {courseDraft.sections.length ? (
            <div className="course-import-preview">
              <div className="section-head">
                <div>
                  <span className="eyebrow">Confirm nội dung</span>
                  <h3>Xem, sửa và kiểm tra bài học trước khi đăng</h3>
                </div>
                <span className="pill">
                  {draftLessons.length} bài · {getCourseQuestionCount(courseDraft.sections)} câu
                </span>
              </div>

              <div className="lesson-import-workbench">
                <div
                  className="import-lesson-strip"
                  ref={importLessonStripRef}
                  onDragOver={scrollDraftLessonStripWhileDragging}
                >
                  <p className="import-lesson-strip__hint">
                    Bài học luôn nằm trong một chương. Dùng nút <strong>Tạo bài mới</strong> ở cuối mỗi chương để thêm bài.
                    Kéo tay cầm ⠿ để đổi vị trí chương, kéo một bài để đổi vị trí trong chương hoặc thả sang chương khác.
                    Bằng bàn phím: <kbd>Alt</kbd> + <kbd>↑</kbd>/<kbd>↓</kbd> đổi thứ tự bài,{' '}
                    <kbd>Alt</kbd> + <kbd>←</kbd>/<kbd>→</kbd> chuyển bài sang chương trước/sau.
                  </p>
                  {courseDraft.sections.map((section, sectionIndex) => {
                    const sectionLessons = Array.isArray(section.lessons) ? section.lessons : [];
                    const isSectionEmpty = sectionLessons.length === 0;
                    const sectionQuestionCount = getCourseQuestionCount([section]);
                    const isLessonDropAtEnd =
                      Boolean(draggedDraftLessonId) &&
                      draftLessonDropTarget?.sectionIndex === sectionIndex &&
                      draftLessonDropTarget?.placement === 'end';
                    const isDraggedLessonFromThisSection = draggedDraftLesson?.sectionIndex === sectionIndex;
                    // Chương đích khi đang kéo bài từ chương khác sang: viền sáng
                    // lên để thấy rõ bài sẽ rơi vào chương nào.
                    const isLessonTargetSection =
                      Boolean(draggedDraftLessonId) &&
                      !isDraggedLessonFromThisSection &&
                      draftLessonDropTarget?.sectionIndex === sectionIndex;
                    const isSectionDragging = sectionIndex === draggedDraftSectionIndex;
                    const isSectionDropBefore =
                      !isSectionDragging &&
                      draftSectionDropTarget?.sectionIndex === sectionIndex &&
                      draftSectionDropTarget?.placement === 'before';
                    const isSectionDropAfter =
                      !isSectionDragging &&
                      draftSectionDropTarget?.sectionIndex === sectionIndex &&
                      draftSectionDropTarget?.placement === 'after';

                    return (
                    <section
                      // Không đưa section.title vào key: tên chương đổi theo
                      // từng ký tự khi gõ, key đổi theo sẽ khiến React huỷ và
                      // dựng lại ô input → mất focus ngay sau 1 ký tự.
                      key={sectionIndex}
                      className={[
                        'import-lesson-section',
                        isSectionEmpty ? 'is-empty' : '',
                        isSectionDragging ? 'is-dragging' : '',
                        isSectionDropBefore ? 'is-drop-before' : '',
                        isSectionDropAfter ? 'is-drop-after' : '',
                        isLessonTargetSection ? 'is-lesson-target' : ''
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      onDragOver={(event) => handleDraftSectionDragOver(event, sectionIndex)}
                      onDrop={(event) => handleDraftSectionDrop(event, sectionIndex)}
                    >
                      {/* draggable chỉ đặt trên tay cầm ⠿, không phải cả khối
                          head — nếu cả head kéo được thì bôi đen chữ trong ô
                          đổi tên sẽ kích hoạt drag thay vì chọn text. */}
                      <div className="import-lesson-section__head">
                        <span
                          className="import-lesson-section__drag"
                          role="button"
                          tabIndex={-1}
                          aria-label="Kéo để đổi vị trí chương"
                          title="Giữ và kéo để đổi vị trí chương"
                          draggable
                          onDragStart={(event) => handleDraftSectionDragStart(event, sectionIndex)}
                          onDragEnd={handleDraftSectionDragEnd}
                        >
                          ⠿
                        </span>
                        <input
                          className="import-lesson-section__title-input"
                          value={section.title || ''}
                          onChange={(event) => renameDraftSection(sectionIndex, event.target.value)}
                          placeholder="Tên chương"
                          aria-label={`Tên chương ${sectionIndex + 1}`}
                        />
                        {/* Xóa chương là hành động phá hủy nên tách hẳn sang mép
                            phải, không đứng cạnh nút tạo bài ở cuối khối. */}
                        <button
                          type="button"
                          className="import-lesson-section__delete"
                          onClick={() => removeDraftSection(sectionIndex)}
                          aria-label={`Xóa chương ${section.title || sectionIndex + 1}`}
                          title="Xóa chương"
                        >
                          ✕
                        </button>
                        <p className="import-lesson-section__meta">
                          {/* Chỉ số vị trí, không lặp lại chữ "Chương": tên chương
                              do giảng viên tự đặt và không đổi khi kéo sắp xếp,
                              nên hai chỗ cùng ghi "Chương 1" sẽ đá nhau ngay sau
                              lần đổi vị trí đầu tiên. */}
                          <span className="import-lesson-section__index">#{sectionIndex + 1}</span>
                          <span>{sectionLessons.length} bài</span>
                          {sectionQuestionCount ? <span>{sectionQuestionCount} câu</span> : null}
                        </p>
                      </div>

                      <div className="import-lesson-section__list">
                        {isSectionEmpty ? (
                          <p className="import-lesson-section__warning" role="status">
                            <span aria-hidden="true">⚠</span>
                            Chương này chưa có bài học. Tạo ít nhất 1 bài hoặc xóa chương thì mới đăng được khóa.
                          </p>
                        ) : null}

                        {sectionLessons.map((lesson, lessonIndex) => {
                          const lessonKey = getDraftLessonKey(lesson);
                          const isSelected = lessonKey === selectedDraftLessonId;
                          const isDragging = lessonKey === draggedDraftLessonId;
                          const isDropBefore =
                            !isDragging &&
                            draftLessonDropTarget?.sectionIndex === sectionIndex &&
                            draftLessonDropTarget?.lessonIndex === lessonIndex &&
                            draftLessonDropTarget?.placement === 'before';
                          const isDropAfter =
                            !isDragging &&
                            draftLessonDropTarget?.sectionIndex === sectionIndex &&
                            draftLessonDropTarget?.lessonIndex === lessonIndex &&
                            draftLessonDropTarget?.placement === 'after';

                          return (
                            <article
                              key={lessonKey}
                              className={[
                                'import-lesson-pill',
                                isSelected ? 'is-active' : '',
                                isDragging ? 'is-dragging' : '',
                                isDropBefore ? 'is-drop-before' : '',
                                isDropAfter ? 'is-drop-after' : ''
                              ]
                                .filter(Boolean)
                                .join(' ')}
                              role="button"
                              tabIndex={0}
                              draggable
                              onClick={() => {
                                setSelectedDraftLessonId(lessonKey);
                                setStudentPreviewLessonId(lessonKey);
                              }}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter' || event.key === ' ') {
                                  event.preventDefault();
                                  setSelectedDraftLessonId(lessonKey);
                                  setStudentPreviewLessonId(lessonKey);
                                  return;
                                }

                                if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
                                  event.preventDefault();
                                  moveDraftLessonByKeyboard(sectionIndex, lessonIndex, event.key === 'ArrowUp' ? -1 : 1);
                                  return;
                                }

                                if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
                                  event.preventDefault();
                                  moveDraftLessonToAdjacentSection(
                                    sectionIndex,
                                    lessonIndex,
                                    event.key === 'ArrowLeft' ? -1 : 1
                                  );
                                }
                              }}
                              onDragStart={(event) => handleDraftLessonDragStart(event, sectionIndex, lessonIndex, lessonKey)}
                              onDragEnd={handleDraftLessonDragEnd}
                              onDragOver={(event) => handleDraftLessonDragOver(event, sectionIndex, lessonIndex, lessonKey)}
                              onDrop={(event) => {
                                // Đang kéo chương: thả trúng pill vẫn phải tính là
                                // thả vào chương chứa nó → nhường cho handler cha.
                                if (!draggedDraftLessonId) {
                                  return;
                                }

                                event.preventDefault();
                                // Không để nổi bọt lên chương: chương cũng có onDrop
                                // cho bài học và sẽ chuyển bài xuống cuối lần nữa.
                                event.stopPropagation();
                                const insertionIndex =
                                  draftLessonDropTarget?.sectionIndex === sectionIndex &&
                                  draftLessonDropTarget?.lessonIndex === lessonIndex &&
                                  draftLessonDropTarget?.placement === 'after'
                                    ? lessonIndex + 1
                                    : lessonIndex;
                                handleDraftLessonDrop(sectionIndex, insertionIndex);
                              }}
                            >
                              <span className="import-lesson-pill__drag" aria-hidden="true">
                                ≡
                              </span>
                              <div className="import-lesson-pill__main">
                                <span>{lesson.lessonNumber ? `Bài ${lesson.lessonNumber}` : `Bài ${lessonIndex + 1}`}</span>
                                <strong>{lesson.title || lesson.attachmentName || 'Bài học mới'}</strong>
                                <small>
                                  {[
                                    lesson.videoUrl ? 'Có video' : 'Chưa có video',
                                    lesson.exerciseType,
                                    lesson.questionCount ? `${lesson.questionCount} câu` : '',
                                    lesson.audioName ? 'Có audio' : '',
                                    lesson.imageName ? 'Có ảnh' : ''
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </small>
                              </div>
                              <button
                                type="button"
                                className="import-lesson-pill__remove"
                                aria-label={`Xóa bài ${lesson.title || lessonIndex + 1}`}
                                title="Xóa bài học"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  removeDraftLesson(sectionIndex, lessonIndex);
                                }}
                              >
                                ✕
                              </button>
                            </article>
                          );
                        })}

                        {/* Một ô duy nhất cho hai việc: bình thường là nút tạo
                            bài của chương này, khi đang kéo thì thành vùng thả
                            để đưa bài xuống cuối — tránh xếp hai khung nét đứt
                            chồng nhau ở đáy mỗi chương. */}
                        <button
                          type="button"
                          className={[
                            'import-lesson-add',
                            isLessonDropAtEnd ? 'is-drop-active' : '',
                            isSectionEmpty ? 'is-required' : ''
                          ]
                            .filter(Boolean)
                            .join(' ')}
                          onClick={() => addDraftLessonToSection(sectionIndex)}
                          aria-label={`Tạo bài mới trong chương ${section.title || sectionIndex + 1}`}
                          onDragOver={(event) => {
                            if (!draggedDraftLessonId) {
                              return;
                            }

                            event.preventDefault();
                            event.stopPropagation();
                            event.dataTransfer.dropEffect = 'move';
                            scrollDraftLessonStripWhileDragging(event);
                            setDraftLessonDropTarget({ sectionIndex, lessonIndex: -1, placement: 'end' });
                          }}
                          onDrop={(event) => {
                            if (!draggedDraftLessonId) {
                              return;
                            }

                            event.preventDefault();
                            event.stopPropagation();
                            handleDraftLessonDropToEnd(sectionIndex);
                          }}
                        >
                          {draggedDraftLessonId
                            ? isDraggedLessonFromThisSection
                              ? 'Thả vào đây để đưa xuống cuối'
                              : `Thả vào đây để chuyển sang ${section.title || `chương ${sectionIndex + 1}`}`
                            : '+ Tạo bài mới'}
                        </button>
                      </div>
                    </section>
                    );
                  })}

                  <button type="button" className="import-lesson-add-section" onClick={addDraftSectionAtEnd}>
                    + Thêm chương mới
                  </button>
                </div>

                {selectedDraftLesson ? (
                  <div className="lesson-edit-panel">
                    <div className="section-head lesson-edit-panel__head">
                      <div>
                        <span className="eyebrow">Sửa bài học</span>
                        <h3>{selectedDraftLesson.title || 'Bài học mới'}</h3>
                      </div>
                      <div className="lesson-edit-panel__actions">
                        <button
                          type="button"
                          className="button-ghost"
                          onClick={() => setStudentPreviewLessonId(selectedDraftLesson.id)}
                        >
                          Student view
                        </button>
                        <span className="pill">{selectedDraftLessonSection?.title || selectedDraftLesson.sectionTitle}</span>
                      </div>
                    </div>

                    <div className="dashboard-form__grid">
                      <label className="auth-field">
                        <span>Tên bài</span>
                        <input
                          value={selectedDraftLesson.title || ''}
                          onChange={(event) =>
                            updateDraftLesson(selectedDraftLesson.sectionIndex, selectedDraftLesson.lessonIndex, {
                              title: event.target.value
                            })
                          }
                        />
                      </label>

                      <label className="auth-field">
                        <span>Dạng bài</span>
                        {/* datalist thay vì select: giảng viên chọn nhanh dạng
                            hay dùng nhưng vẫn gõ được giá trị tự do — dạng bài
                            nhập từ Excel không bị mất khi mở lại. */}
                        <input
                          list="draft-lesson-exercise-types"
                          value={selectedDraftLesson.exerciseType || ''}
                          onChange={(event) =>
                            updateDraftLesson(selectedDraftLesson.sectionIndex, selectedDraftLesson.lessonIndex, {
                              exerciseType: event.target.value
                            })
                          }
                          placeholder="Chọn hoặc nhập dạng bài"
                        />
                        <datalist id="draft-lesson-exercise-types">
                          {DRAFT_LESSON_EXERCISE_TYPES.map((type) => (
                            <option key={type} value={type} />
                          ))}
                        </datalist>
                      </label>

                      <label className="auth-field auth-field--full">
                        <span>Ghi chú bài học</span>
                        <textarea
                          rows="2"
                          value={selectedDraftLesson.note || ''}
                          onChange={(event) =>
                            updateDraftLesson(selectedDraftLesson.sectionIndex, selectedDraftLesson.lessonIndex, {
                              note: event.target.value
                            })
                          }
                        />
                      </label>

                      <label className="auth-field auth-field--full">
                        <span>Video bài học từ Google Drive</span>
                        <input
                          value={selectedDraftLesson.videoUrl || ''}
                          onChange={(event) =>
                            // Ghi vào tab video để lesson.videoUrl và tab không lệch nhau.
                            updateDraftLessonVideoUrl(
                              selectedDraftLesson.sectionIndex,
                              selectedDraftLesson.lessonIndex,
                              event.target.value,
                              selectedDraftLesson.videoTitle ||
                                selectedDraftLesson.title ||
                                `Bài ${selectedDraftLesson.lessonNumber || ''}`.trim()
                            )
                          }
                          placeholder="Dán link share Google Drive của video bài học"
                        />
                        <small className="field-hint">
                          {selectedDraftLesson.videoUrl
                            ? getVideoEmbedIssue(selectedDraftLesson.videoUrl) ||
                              getVideoAccessHint(selectedDraftLesson.videoUrl) ||
                              `${getVideoSourceLabel(selectedDraftLesson.videoUrl)} · học viên sẽ xem video này trước bài tập.`
                            : 'Chưa có video cho bài này.'}
                        </small>
                      </label>

                      <label className="auth-field">
                        <span>File nghe nếu có</span>
                        <input
                          type="file"
                          accept="audio/*"
                          onChange={(event) =>
                            handleDraftLessonAsset(
                              selectedDraftLesson.sectionIndex,
                              selectedDraftLesson.lessonIndex,
                              'audio',
                              event.target.files?.[0]
                            )
                          }
                        />
                        <small className="field-hint">{selectedDraftLesson.audioName || 'Chưa thêm file nghe'}</small>
                      </label>

                      <label className="auth-field">
                        <span>Ảnh nếu có</span>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={(event) =>
                            handleDraftLessonAsset(
                              selectedDraftLesson.sectionIndex,
                              selectedDraftLesson.lessonIndex,
                              'image',
                              event.target.files?.[0]
                            )
                          }
                        />
                        <small className="field-hint">{selectedDraftLesson.imageName || 'Chưa thêm ảnh'}</small>
                      </label>
                    </div>

                    {/* Chủ đề gồm nhiều tab bài tập độc lập — chọn tab rồi soạn câu hỏi cho riêng tab đó. */}
                    <div className="draft-tab-bar">
                      <div className="draft-tab-bar__head">
                        <span className="eyebrow">Tab bài tập của chủ đề</span>
                        <button
                          type="button"
                          className="button-ghost"
                          onClick={() =>
                            addDraftExerciseTab(selectedDraftLesson.sectionIndex, selectedDraftLesson.lessonIndex)
                          }
                        >
                          + Thêm tab
                        </button>
                      </div>

                      {selectedDraftExerciseTabs.length ? (
                        <div className="draft-tab-bar__list">
                          {selectedDraftExerciseTabs.map((tab, tabIndex) => (
                            // Bấm chỗ nào trong chip cũng mở tab đó. Trước đây chỉ
                            // mỗi nút số tròn 28px đổi được tab, còn tên tab lại là
                            // ô input đổi tên: bấm vào tên — chỗ to nhất, dễ bấm
                            // nhất — chỉ đặt con trỏ vào ô chữ chứ không đổi tab,
                            // nên mọi thao tác sửa sau đó rơi vào tab cũ.
                            <div
                              key={tab.id}
                              className={`draft-tab-chip ${tab.id === activeDraftTab?.id ? 'is-active' : ''}`}
                              onClick={() => setActiveDraftTabId(tab.id)}
                            >
                              <button
                                type="button"
                                className="draft-tab-chip__select"
                                aria-pressed={tab.id === activeDraftTab?.id}
                                title="Soạn câu hỏi cho tab này"
                              >
                                {tabIndex + 1}
                              </button>
                              <input
                                className="draft-tab-chip__title"
                                value={tab.title}
                                // Đặt con trỏ vào ô đổi tên cũng là mở tab đó: gõ
                                // tên tab này trong khi đang soạn câu của tab khác
                                // là cái bẫy cũ.
                                onFocus={() => setActiveDraftTabId(tab.id)}
                                onChange={(event) =>
                                  renameDraftTab(
                                    selectedDraftLesson.sectionIndex,
                                    selectedDraftLesson.lessonIndex,
                                    tab.id,
                                    event.target.value
                                  )
                                }
                                placeholder="VD: Bài tập ngữ pháp 1"
                              />
                              <span className="pill">{countLessonTabQuestions(tab)}</span>
                              <button
                                type="button"
                                className="button-ghost"
                                disabled={tabIndex === 0}
                                onClick={() =>
                                  moveDraftTab(
                                    selectedDraftLesson.sectionIndex,
                                    selectedDraftLesson.lessonIndex,
                                    tab.id,
                                    -1
                                  )
                                }
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                className="button-ghost"
                                disabled={tabIndex === selectedDraftExerciseTabs.length - 1}
                                onClick={() =>
                                  moveDraftTab(
                                    selectedDraftLesson.sectionIndex,
                                    selectedDraftLesson.lessonIndex,
                                    tab.id,
                                    1
                                  )
                                }
                              >
                                ↓
                              </button>
                              <button
                                type="button"
                                className="button-ghost"
                                onClick={(event) => {
                                  // Không để click nổi bọt lên chip: chip sẽ mở
                                  // lại đúng cái tab vừa bị xóa.
                                  event.stopPropagation();
                                  deleteDraftTab(
                                    selectedDraftLesson.sectionIndex,
                                    selectedDraftLesson.lessonIndex,
                                    tab.id
                                  );
                                }}
                              >
                                Xóa
                              </button>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="field-hint">
                          Chủ đề chưa có tab bài tập. Bấm &ldquo;Thêm tab&rdquo;, hoặc nhập Excel / thêm câu hỏi thủ
                          công bên dưới để tự tạo tab đầu tiên.
                        </p>
                      )}
                    </div>

                    <div className="lesson-question-editor">
                      <div className="lesson-question-editor__toolbar">
                        <div>
                          <span className="eyebrow">
                            {activeDraftTab ? `Câu hỏi · ${activeDraftTab.title}` : 'Bài vận dụng dưới video'}
                          </span>
                          <strong>{activeDraftTabQuestions.length} câu</strong>
                        </div>
                        <div className="lesson-question-editor__actions">
                          <label className="button-ghost video-question-file-button">
                            Nhập Excel
                            <input
                              type="file"
                              accept=".xls,.xlsx"
                              onChange={(event) => {
                                void handleDraftLessonQuestionFile(
                                  selectedDraftLesson.sectionIndex,
                                  selectedDraftLesson.lessonIndex,
                                  activeDraftTab?.id || '',
                                  event.target.files?.[0]
                                );
                                event.target.value = '';
                              }}
                            />
                          </label>
                          <button
                            type="button"
                            className="button-ghost"
                            onClick={() =>
                              addDraftLessonQuestion(
                                selectedDraftLesson.sectionIndex,
                                selectedDraftLesson.lessonIndex,
                                activeDraftTab?.id || ''
                              )
                            }
                          >
                            Thêm thủ công
                          </button>
                        </div>
                      </div>

                      {activeDraftTabQuestions.map((question, questionIndex) => {
                        const questionType = getDraftQuestionType(question);
                        const patchQuestion = (patch) =>
                          updateDraftQuestion(
                            selectedDraftLesson.sectionIndex,
                            selectedDraftLesson.lessonIndex,
                            activeDraftTab?.id,
                            questionIndex,
                            patch
                          );

                        return (
                          <article key={question.id || `${selectedDraftLesson.id}-q-${questionIndex}`} className="lesson-question-editor__item">
                            <div className="lesson-question-editor__head">
                              <strong>Câu {question.number || questionIndex + 1}</strong>

                              <label>
                                <span>Dạng câu hỏi</span>
                                <select
                                  value={questionType}
                                  onChange={(event) =>
                                    patchQuestion(buildDraftQuestionTypePatch(question, event.target.value))
                                  }
                                >
                                  {LESSON_QUESTION_TYPES.map((type) => (
                                    <option key={type.value} value={type.value}>
                                      {type.label}
                                    </option>
                                  ))}
                                </select>
                              </label>

                              {questionType === 'multiple_choice' ? (
                                <label>
                                  <span>Đáp án đúng</span>
                                  <select
                                    value={question.correctAnswer || question.answer || ''}
                                    onChange={(event) =>
                                      patchQuestion({
                                        answer: event.target.value,
                                        correctAnswer: event.target.value
                                      })
                                    }
                                  >
                                    <option value="">Chọn đáp án</option>
                                    {(question.options || []).map((option) => (
                                      <option key={option.label} value={option.label}>
                                        {option.label}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              ) : null}

                              {questionType === 'true_false' ? (
                                <label>
                                  <span>Đáp án đúng</span>
                                  <select
                                    value={question.correctAnswer === 'false' ? 'false' : 'true'}
                                    onChange={(event) =>
                                      patchQuestion({
                                        answer: event.target.value,
                                        correctAnswer: event.target.value
                                      })
                                    }
                                  >
                                    <option value="true">Đúng</option>
                                    <option value="false">Sai</option>
                                  </select>
                                </label>
                              ) : null}

                              <button
                                type="button"
                                className="button-ghost video-question-card__delete"
                                onClick={() =>
                                  deleteDraftQuestion(
                                    selectedDraftLesson.sectionIndex,
                                    selectedDraftLesson.lessonIndex,
                                    activeDraftTab?.id,
                                    questionIndex
                                  )
                                }
                              >
                                Xóa câu
                              </button>
                            </div>

                            <label className="auth-field auth-field--full">
                              <span>Nội dung câu</span>
                              <input
                                value={question.prompt || ''}
                                onChange={(event) => patchQuestion({ prompt: event.target.value })}
                              />
                            </label>

                            {questionType === 'multiple_choice' ? (
                              <>
                                <div className="question-option-editor">
                                  {(question.options || []).map((option, optionIndex) => (
                                    <label key={`${question.id}-${option.label}`} className="auth-field">
                                      <span>Lựa chọn {option.label}</span>
                                      <input
                                        value={option.text || ''}
                                        onChange={(event) =>
                                          updateDraftQuestionOption(
                                            selectedDraftLesson.sectionIndex,
                                            selectedDraftLesson.lessonIndex,
                                            activeDraftTab?.id,
                                            questionIndex,
                                            optionIndex,
                                            event.target.value
                                          )
                                        }
                                      />
                                    </label>
                                  ))}
                                </div>

                                {(question.options || []).length < 4 ? (
                                  <button
                                    type="button"
                                    className="button-ghost"
                                    onClick={() => {
                                      const nextLabel = DRAFT_OPTION_LABELS[(question.options || []).length];
                                      patchQuestion({
                                        options: [...(question.options || []), { label: nextLabel, text: '' }]
                                      });
                                    }}
                                  >
                                    Thêm lựa chọn
                                  </button>
                                ) : null}
                              </>
                            ) : null}

                            {questionType === 'fill_blank' || questionType === 'listening' ? (
                              <label className="auth-field auth-field--full">
                                <span>
                                  {questionType === 'listening'
                                    ? 'Đáp án đúng — nội dung học viên nghe rồi gõ lại (nhiều cách viết thì phân cách bằng dấu phẩy)'
                                    : 'Đáp án chấp nhận (phân cách bằng dấu phẩy)'}
                                </span>
                                <input
                                  value={getAcceptedAnswersText(question)}
                                  placeholder={questionType === 'listening' ? 'I go to school every day' : 'hello world, hello-world'}
                                  onChange={(event) =>
                                    patchQuestion({
                                      acceptedAnswersText: event.target.value,
                                      acceptedAnswers: parseAcceptedAnswers(event.target.value)
                                    })
                                  }
                                />
                                <small className="field-hint">
                                  {questionType === 'fill_blank'
                                    ? 'Dùng ____ trong nội dung câu để đánh dấu chỗ trống. Chấm bỏ qua hoa/thường và dấu câu.'
                                    : 'Gắn file nghe cho câu này ở ô "File nghe của câu hỏi" bên dưới.'}
                                </small>
                              </label>
                            ) : null}

                            {questionType === 'matching' ? (
                              <label className="auth-field auth-field--full">
                                <span>Các cặp nối (mỗi dòng: Vế trái = Vế phải)</span>
                                <textarea
                                  rows="4"
                                  value={getPairsText(question)}
                                  placeholder={'dog = con chó\ncat = con mèo'}
                                  onChange={(event) =>
                                    patchQuestion({
                                      pairsText: event.target.value,
                                      pairs: parsePairs(event.target.value)
                                    })
                                  }
                                />
                                <small className="field-hint">Mỗi cặp đúng được 1 điểm.</small>
                              </label>
                            ) : null}

                            {questionType === 'reading' ? (
                              <label className="auth-field auth-field--full">
                                <span>Các từ luyện đọc (mỗi dòng một từ)</span>
                                <textarea
                                  rows="5"
                                  value={getReadingWordsText(question)}
                                  placeholder={'你好 | nǐ hǎo | xin chào\n很好 | hěn hǎo | rất tốt\n不忙'}
                                  onChange={(event) =>
                                    patchQuestion({
                                      readingWordsText: event.target.value,
                                      readingWords: parseReadingWordsText(event.target.value)
                                    })
                                  }
                                />
                                <small className="field-hint">
                                  Thứ tự: chữ Hán | phiên âm | nghĩa. Phiên âm và nghĩa bỏ trống được. Học viên
                                  bấm vào ô để nghe phát âm; dạng này không tính điểm.
                                </small>
                              </label>
                            ) : null}

                            {questionType === 'writing' ? (
                              <label className="auth-field auth-field--full">
                                <span>Đáp án mẫu (hiện cho học viên sau khi nộp để tự đối chiếu)</span>
                                <textarea
                                  rows="3"
                                  value={question.sampleAnswer || ''}
                                  onChange={(event) => patchQuestion({ sampleAnswer: event.target.value })}
                                />
                                <small className="field-hint">Dạng viết không chấm tự động nên không tính vào điểm.</small>
                              </label>
                            ) : null}

                            {/* File nghe riêng của câu — mọi dạng câu đều gắn được
                                (trắc nghiệm "nghe rồi chọn đáp án", không riêng dạng
                                Nghe & gõ lại). Khác ô "File nghe" của bài học ở trên,
                                vốn là một file dùng chung cả bài. */}
                            <AudioUploadField
                              label={
                                questionType === 'listening'
                                  ? 'File nghe của câu hỏi (học viên nghe rồi gõ lại)'
                                  : 'File nghe của câu hỏi (tùy chọn)'
                              }
                              audioUrl={question.audioUrl || ''}
                              audioName={question.audioName || ''}
                              upload={(file, onProgress) =>
                                uploadLessonAudio(
                                  file,
                                  selectedDraftLesson.databaseId || selectedDraftLesson.id || '',
                                  onProgress
                                )
                              }
                              onUploaded={({ audioUrl, audioName }) => patchQuestion({ audioUrl, audioName })}
                              onClear={() => patchQuestion({ audioUrl: '', audioName: '' })}
                            />

                            {/* Ảnh riêng của câu — dùng cho dạng "nhìn hình chọn từ".
                                Khác ô "Ảnh nếu có" ở trên, vốn là một ảnh dùng chung cả bài. */}
                            <ImageUploadField
                              label="Ảnh của câu hỏi (tùy chọn)"
                              bucketHint="course-images"
                              imageUrl={question.imageUrl || ''}
                              imageName={question.imageName || ''}
                              upload={(file) =>
                                uploadLessonImage(
                                  file,
                                  selectedDraftLesson.databaseId || selectedDraftLesson.id || ''
                                )
                              }
                              onUploaded={({ imageUrl, imageName }) => patchQuestion({ imageUrl, imageName })}
                              onClear={() => patchQuestion({ imageUrl: '', imageName: '' })}
                            />

                            <label className="auth-field auth-field--full">
                              <span>Ghi chú</span>
                              <input
                                value={question.note || ''}
                                onChange={(event) => patchQuestion({ note: event.target.value })}
                              />
                            </label>
                          </article>
                        );
                      })}

                      {!(Array.isArray(selectedDraftLesson.exercises) ? selectedDraftLesson.exercises : selectedDraftLesson.questions || []).length ? (
                        <p className="empty-state">Bài này chưa có câu hỏi. Bạn có thể đăng bài dạng tài liệu hoặc nhập lại Excel có câu hỏi.</p>
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </div>

              {studentPreviewLesson ? (
                <LessonStudentViewPreview lesson={studentPreviewLesson} />
              ) : null}
            </div>
          ) : (
            /* Chưa có chương nào: mở sẵn một lối đi thay vì để giảng viên đoán
               rằng bắt buộc phải qua Drive/Excel/nhập thủ công mới bắt đầu được. */
            <div className="course-import-preview course-outline-empty">
              <span className="eyebrow">Nội dung khóa học</span>
              <h3>Bắt đầu bằng một chương</h3>
              <p>
                Khóa học được xếp theo chương, mỗi chương chứa các bài học. Tạo chương đầu tiên rồi thêm bài vào bên
                trong, hoặc dùng Drive / Excel / nhập thủ công ở trên để sinh sẵn cả chương lẫn bài.
              </p>
              <button type="button" className="button" onClick={addDraftSectionAtEnd}>
                + Tạo chương đầu tiên
              </button>
            </div>
          )}

          <button type="submit" className="button dashboard-submit" disabled={saving}>
            {saving ? 'Đang lưu...' : editingCourseId ? 'Cập nhật khóa học' : 'Confirm và đăng bài'}
          </button>

          {message.text ? (
            <div
              role={message.type === 'success' ? 'status' : 'alert'}
              className={`auth-message teacher-submit-feedback ${message.type === 'success' ? 'auth-message--success' : ''}`}
            >
              {message.text}
            </div>
          ) : null}
        </form>
        ) : null}

          {teacherSection === 'de-thi' ? (
            <div className="teacher-console-wide">
              <TeacherExamPanel teacherId={teacherId} accessToken={auth.session?.access_token} />
            </div>
          ) : null}

          </div>
        </div>
      </section>
    </DashboardShell>
  );
}

const emptyProfileDraft = {
  id: '',
  fullName: '',
  email: '',
  phone: '',
  role: 'student',
  avatarUrl: '',
  source: 'local'
};

const emptyCourseDraft = {
  id: '',
  databaseId: '',
  slug: '',
  title: '',
  description: '',
  price: '490000',
  tutoringPrice: '',
  status: 'published',
  teacherId: '',
  bannerUrl: '',
  source: ''
};

// Ô "giảng viên bàn giao" phải phân biệt "chưa chọn ai" ('') với "khóa đang
// không gắn giảng viên nào", nên nhóm khóa mồ côi mang giá trị riêng.
const UNASSIGNED_TEACHER_VALUE = '__unassigned__';

const emptyLessonDraft = {
  id: '',
  databaseId: '',
  courseId: '',
  chapterId: '',
  title: '',
  content: '',
  videoUrl: '',
  position: '1',
  isPreview: false,
  source: ''
};

const permissionLabels = {
  viewLearning: 'Xem phòng học',
  manageOwnProgress: 'Lưu tiến độ cá nhân',
  manageUsers: 'Quản lý học viên',
  manageCourses: 'Quản lý khóa học',
  manageLessons: 'Quản lý bài học',
  manageTeachers: 'Quản lý giảng viên',
  manageSystem: 'Quyền hệ thống'
};

const adminRoleLabels = {
  student: 'Học viên',
  teacher: 'Giảng viên',
  admin: 'Quản trị'
};

const paymentStatusLabels = {
  pending_payment: 'Chờ chuyển khoản',
  pending: 'Chờ chuyển khoản',
  // Đơn tồn từ luồng duyệt tay trước khi chuyển sang SePay.
  awaiting_admin: 'Chờ admin mở khóa (đơn cũ)',
  paid: 'Đã mở khóa',
  failed: 'Thất bại',
  cancelled: 'Đã hủy'
};

// Bảng quản trị trước đây đổ 10 khối quản lý vào cùng một tab "Tổng quan", cuộn
// mãi mới tới nơi cần. Tách theo đầu việc, mỗi lúc chỉ dựng một mục.
const ADMIN_SECTIONS = [
  { id: 'tong-quan', label: 'Tổng quan' },
  { id: 'thanh-toan', label: 'Thanh toán' },
  { id: 'nguoi-dung', label: 'Người dùng' },
  { id: 'khoa-bai', label: 'Khóa & bài học' },
  { id: 'combo', label: 'Combo & giảm giá' },
  { id: 'de-thi', label: 'Đề thi & kết quả' },
  { id: 'hoan-hoc-phi', label: 'Hoàn học phí' },
  { id: 'he-thong', label: 'Hệ thống' }
];

// Cùng nhãn với ô chọn Trạng thái trong form khóa học.
const COURSE_STATUS_LABELS = { draft: 'Nháp', published: 'Công khai', hidden: 'Ẩn' };

function formatMoney(value) {
  return formatVnd(value);
}

function getCourseKey(course) {
  return course.databaseId || course.id;
}

function getCourseTitle(courseLookup, courseId) {
  return courseLookup.get(courseId)?.title || courseLookup.get(String(courseId || '').toLowerCase())?.title || 'Chưa gắn khóa';
}

// Gắn data-label (tên cột) cho từng <td> của dòng — trên điện thoại bảng
// admin xếp thành thẻ dọc và nhãn này hiện trước mỗi giá trị (xem ux.css).
function labelTableCells(row, columns) {
  if (!React.isValidElement(row)) {
    return row;
  }

  let columnIndex = 0;
  const cells = React.Children.map(row.props.children, (cell) => {
    if (!React.isValidElement(cell)) {
      return cell;
    }

    const label = columns[columnIndex];
    columnIndex += 1;
    return cell.type === 'td' && label && !cell.props['data-label']
      ? React.cloneElement(cell, { 'data-label': label })
      : cell;
  });

  return React.cloneElement(row, undefined, cells);
}

function AdminDataTable({ columns, rows, emptyText, renderRow, pageSize = 8, paginationLabel = 'mục' }) {
  const pagination = usePagination(rows, {
    pageSize,
    resetKey: rows.length
  });

  return (
    <>
      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column}>{column}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length ? pagination.pageItems.map((row, index) => labelTableCells(renderRow(row, index), columns)) : (
              <tr>
                <td colSpan={columns.length}>{emptyText}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <PaginationControls {...pagination} label={paginationLabel} />
    </>
  );
}

export function AdminDashboardPage() {
  usePageTitle('Quản trị hệ thống');
  const auth = useAuth();
  const [adminData, setAdminData] = useState({
    profiles: [],
    courses: [],
    lessons: [],
    orders: [],
    progress: [],
    assignments: [],
    rolePermissions: defaultRolePermissions,
    mode: 'local'
  });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState({ type: '', text: '' });
  const [profileDraft, setProfileDraft] = useState(emptyProfileDraft);
  const [courseDraft, setCourseDraft] = useState(emptyCourseDraft);
  const [lessonDraft, setLessonDraft] = useState(emptyLessonDraft);
  const [permissionDraft, setPermissionDraft] = useState(defaultRolePermissions);
  const [uploadingCourseBanner, setUploadingCourseBanner] = useState(false);
  const [courseBannerError, setCourseBannerError] = useState('');

  // ── Bàn giao khóa học giữa các giảng viên ──────────────
  const [transferFromTeacherId, setTransferFromTeacherId] = useState('');
  const [transferToTeacherId, setTransferToTeacherId] = useState('');
  const [transferCourseKeys, setTransferCourseKeys] = useState([]);
  const [transferIncludeExams, setTransferIncludeExams] = useState(true);
  const [transferIncludeAssignments, setTransferIncludeAssignments] = useState(true);
  const [transferring, setTransferring] = useState(false);

  // ── New feature state ──────────────────────────────────
  // Mục đang xem nằm trong URL (?muc=...) thay vì useState: F5 không văng về
  // "Tổng quan", back quay lại đúng mục vừa xem, và gửi được link tới đúng chỗ.
  const { activeId: adminSection, setActiveId: setAdminSection } = useDashboardSection(ADMIN_SECTIONS);
  const [usersWithOrders, setUsersWithOrders] = useState({ profiles: [], orders: [] });
  const [studentRoster, setStudentRoster] = useState([]);
  const [userFilter, setUserFilter] = useState('all'); // 'all' | 'purchased' | 'not_purchased'
  const [userSearch, setUserSearch] = useState('');
  const [userCourseFilter, setUserCourseFilter] = useState('all');
  const [userStartDate, setUserStartDate] = useState('');
  const [userEndDate, setUserEndDate] = useState('');
  const [detailUserId, setDetailUserId] = useState('');
  const [activityLogs, setActivityLogs] = useState([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityFilter, setActivityFilter] = useState('');
  const videoUploadRef = useRef(null);
  const [videoUploadProgress, setVideoUploadProgress] = useState(0);
  const [videoUploading, setVideoUploading] = useState(false);
  const [confirmationOrder, setConfirmationOrder] = useState(null);
  const [confirmationAction, setConfirmationAction] = useState('');
  const [confirmationInput, setConfirmationInput] = useState('');
  const [confirmationPhrase, setConfirmationPhrase] = useState('');

  async function reloadAdminData() {
    setLoading(true);
    setLoadError('');

    try {
      const [nextData, nextUsers, nextRoster] = await Promise.all([
        getAdminDashboardData(),
        getUsersWithPurchaseInfo(),
        getStudentRoster({ accessToken: auth.session?.access_token }),
      ]);
      setAdminData(nextData);
      setPermissionDraft(nextData.rolePermissions);
      setUsersWithOrders(nextUsers);
      setStudentRoster(nextRoster);
    } catch (error) {
      // Thiếu catch thì bảng quản trị kẹt ở màn "Đang tải..." vĩnh viễn.
      console.warn('[reloadAdminData]', error?.message || error);
      setLoadError(toFriendlyError(error, 'Chưa tải được dữ liệu quản trị.'));
    } finally {
      setLoading(false);
    }
  }

  async function loadActivityLogs() {
    setActivityLoading(true);

    try {
      const logs = await getActivityLogs(null, { limit: 200 });
      setActivityLogs(logs);
    } catch (error) {
      console.warn('[loadActivityLogs]', error?.message || error);
      setActivityLogs([]);
    } finally {
      setActivityLoading(false);
    }
  }

  useEffect(() => {
    void reloadAdminData();
  }, []);

  useEffect(() => {
    if (adminSection === 'he-thong') void loadActivityLogs();
  }, [adminSection]);

  // Thông báo của mục trước không được đi theo sang mục khác.
  useEffect(() => {
    setMessage({ type: '', text: '' });
  }, [adminSection]);

  // Nút Xóa/Lưu thường nằm sâu trong bảng — kéo thông báo vào tầm nhìn.
  const adminMessageRef = useRef(null);
  useEffect(() => {
    if (message.text && adminMessageRef.current) {
      scrollIntoViewRespectingMotion(adminMessageRef.current, { block: 'nearest' });
    }
  }, [message]);

  const profiles = adminData.profiles;
  const students = profiles.filter((profile) => profile.role === 'student');
  const teachers = profiles.filter((profile) => profile.role === 'teacher');
  const admins = profiles.filter((profile) => profile.role === 'admin');

  const profileLookup = useMemo(
    () => new Map(profiles.map((profile) => [profile.id, profile])),
    [profiles]
  );

  const courseLookup = useMemo(() => {
    const lookup = new Map();
    adminData.courses.forEach((course) => {
      lookup.set(course.id, course);
      lookup.set(course.databaseId, course);
      lookup.set(String(course.id || '').toLowerCase(), course);
      lookup.set(String(course.databaseId || '').toLowerCase(), course);
    });
    return lookup;
  }, [adminData.courses]);

  const lessonsByCourse = useMemo(() => {
    const lookup = new Map();

    adminData.lessons.forEach((lesson) => {
      const courseId = lesson.courseId || '';
      const bucket = lookup.get(courseId) || [];
      bucket.push(lesson);
      lookup.set(courseId, bucket);
    });

    lookup.forEach((lessons) => {
      lessons.sort((left, right) => {
        const positionDiff = Number(left.position || 0) - Number(right.position || 0);
        if (positionDiff) return positionDiff;
        return String(left.title || '').localeCompare(String(right.title || ''), 'vi');
      });
    });

    return lookup;
  }, [adminData.lessons]);

  const lessonRows = useMemo(() => {
    return [...adminData.lessons].sort((left, right) => {
      const courseDiff = String(left.courseId || '').localeCompare(String(right.courseId || ''), 'vi');
      if (courseDiff) return courseDiff;

      const positionDiff = Number(left.position || 0) - Number(right.position || 0);
      if (positionDiff) return positionDiff;

      return String(left.title || '').localeCompare(String(right.title || ''), 'vi');
    });
  }, [adminData.lessons]);

  const paidOrders = adminData.orders.filter((order) => order.status === 'paid');
  const paymentReviewOrders = adminData.orders.filter((order) =>
    ['pending_payment', 'pending', 'awaiting_admin', 'paid'].includes(order.status)
  );
  const paymentPagination = usePagination(paymentReviewOrders, { pageSize: 10 });
  // Chỉ mục thanh toán mới gắn số: đơn chờ duyệt là việc tồn đọng cần xử lý,
  // các mục khác chỉ là nơi tra cứu nên dán số vào sẽ làm loãng.
  const adminNavSections = useMemo(
    () =>
      ADMIN_SECTIONS.map((section) =>
        section.id === 'thanh-toan' ? { ...section, badge: paymentReviewOrders.length || null } : section
      ),
    [paymentReviewOrders.length]
  );
  const confirmationCourse = confirmationOrder
    ? courseLookup.get(confirmationOrder.courseId) || courseLookup.get(confirmationOrder.localCourseId)
    : null;
  const confirmationStudent = confirmationOrder
    ? profileLookup.get(confirmationOrder.userId)
    : null;
  const confirmationCourseTitle = confirmationOrder?.courseTitle || confirmationCourse?.title || confirmationOrder?.courseId;
  const confirmationStudentName = confirmationOrder?.studentName || confirmationStudent?.fullName || confirmationOrder?.studentEmail || confirmationOrder?.userId;
  const revenue = paidOrders.reduce((total, order) => total + Number(order.amount || 0), 0);

  const metrics = useMemo(
    () => [
      { label: 'Người dùng', value: String(profiles.length) },
      { label: 'Giảng viên', value: String(teachers.length) },
      { label: 'Học viên', value: String(students.length) },
      { label: 'Khóa / Bài', value: `${adminData.courses.length}/${adminData.lessons.length}` }
    ],
    [adminData.courses.length, adminData.lessons.length, profiles.length, students.length, teachers.length]
  );

  const teacherSummary = useMemo(
    () =>
      teachers.map((teacher) => {
        const teacherCourses = adminData.courses.filter((course) => course.teacherId === teacher.id);
        const teacherAssignments = adminData.assignments.filter((assignment) => assignment.teacher_id === teacher.id);
        return {
          ...teacher,
          coursesCount: teacherCourses.length,
          assignmentsCount: teacherAssignments.length,
          publishedCount: teacherCourses.filter((course) => course.status === 'published').length
        };
      }),
    [adminData.assignments, adminData.courses, teachers]
  );

  // Danh sách khóa của giảng viên đang được chọn để bàn giao.
  const transferSourceCourses = useMemo(() => {
    if (!transferFromTeacherId) {
      return [];
    }

    const ownerId = transferFromTeacherId === UNASSIGNED_TEACHER_VALUE ? '' : transferFromTeacherId;
    return adminData.courses.filter((course) => (course.teacherId || '') === ownerId);
  }, [adminData.courses, transferFromTeacherId]);

  const selectedTransferCourses = useMemo(
    () => transferSourceCourses.filter((course) => transferCourseKeys.includes(getCourseKey(course))),
    [transferCourseKeys, transferSourceCourses]
  );

  const studentSummary = useMemo(
    () =>
      students.map((student) => {
        const studentOrders = adminData.orders.filter((order) => order.userId === student.id);
        const completedLessons = adminData.progress.filter((item) => item.userId === student.id && item.completed);
        return {
          ...student,
          ordersCount: studentOrders.length,
          paidCourses: studentOrders.filter((order) => order.status === 'paid').length,
          completedLessons: completedLessons.length
        };
      }),
    [adminData.orders, adminData.progress, students]
  );
  // Gộp bảng "Khóa học hệ thống" (export) + "Người dùng" thành 1 nguồn: mỗi
  // học sinh có bao nhiêu khóa đã đăng ký/mua, buổi học & hạn gói tính theo
  // lần mua GẦN NHẤT của khóa đó (studentRoster đã tính sẵn qua getStudentRoster).
  const enrollmentsByUserId = useMemo(() => {
    const map = new Map();
    studentRoster.forEach((row) => {
      const bucket = map.get(row.studentId) || [];
      bucket.push(row);
      map.set(row.studentId, bucket);
    });
    map.forEach((bucket) => bucket.sort((a, b) => new Date(b.enrolledAt) - new Date(a.enrolledAt)));
    return map;
  }, [studentRoster]);

  function normalizeUserSearchValue(value) {
    return String(value || '').toLowerCase().trim();
  }

  function normalizeUserSearchPhone(value) {
    return String(value || '').replace(/\D/g, '');
  }

  const userCourseOptions = useMemo(() => {
    const map = new Map();
    studentRoster.forEach((row) => {
      if (row.courseId && !map.has(row.courseId)) {
        map.set(row.courseId, row.courseTitle);
      }
    });
    return Array.from(map.entries()).map(([id, title]) => ({ id, title }));
  }, [studentRoster]);

  const hasActiveUserFilters = Boolean(
    userSearch || userFilter !== 'all' || userCourseFilter !== 'all' || userStartDate || userEndDate
  );

  function clearUserFilters() {
    setUserSearch('');
    setUserFilter('all');
    setUserCourseFilter('all');
    setUserStartDate('');
    setUserEndDate('');
  }

  const filteredUsers = useMemo(() => {
    const normalizedSearch = normalizeUserSearchValue(userSearch);
    const searchDigits = normalizeUserSearchPhone(userSearch);
    // Lọc theo "Ngày đăng ký" — đúng cột ngày đang hiển thị trên bảng này
    // (khác với Tiến độ học sinh, nơi mỗi dòng là 1 lượt mua nên lọc theo
    // ngày mua; ở đây mỗi dòng là 1 user nên lọc theo ngày tạo tài khoản).
    const startTime = userStartDate ? new Date(userStartDate).setHours(0, 0, 0, 0) : null;
    const endTime = userEndDate ? new Date(userEndDate).setHours(23, 59, 59, 999) : null;

    return usersWithOrders.profiles.filter((user) => {
      const paidCount = usersWithOrders.orders.filter(
        (order) => order.userId === user.id && order.status === 'paid'
      ).length;

      if (userFilter === 'purchased' && paidCount === 0) return false;
      if (userFilter === 'not_purchased' && paidCount > 0) return false;
      if (['student', 'teacher', 'admin'].includes(userFilter) && user.role !== userFilter) return false;

      if (userCourseFilter !== 'all') {
        const enrollments = enrollmentsByUserId.get(user.id) || [];
        if (!enrollments.some((enrollment) => enrollment.courseId === userCourseFilter)) return false;
      }

      if (startTime !== null || endTime !== null) {
        const createdTime = user.createdAt ? new Date(user.createdAt).getTime() : null;
        if (createdTime === null) return false;
        if (startTime !== null && createdTime < startTime) return false;
        if (endTime !== null && createdTime > endTime) return false;
      }

      if (normalizedSearch) {
        const matchesName = normalizeUserSearchValue(user.fullName).includes(normalizedSearch);
        const matchesEmail = normalizeUserSearchValue(user.email).includes(normalizedSearch);
        const matchesPhone = Boolean(searchDigits) && normalizeUserSearchPhone(user.phone).includes(searchDigits);
        if (!matchesName && !matchesEmail && !matchesPhone) return false;
      }

      return true;
    });
  }, [
    userFilter,
    userSearch,
    userCourseFilter,
    userStartDate,
    userEndDate,
    usersWithOrders.orders,
    usersWithOrders.profiles,
    enrollmentsByUserId
  ]);
  const usersPagination = usePagination(filteredUsers, {
    pageSize: 10,
    resetKey: `${userFilter}|${userSearch}|${userCourseFilter}|${userStartDate}|${userEndDate}|${filteredUsers.length}`
  });
  const detailUser = detailUserId ? usersWithOrders.profiles.find((user) => user.id === detailUserId) : null;
  const detailEnrollments = detailUserId ? enrollmentsByUserId.get(detailUserId) || [] : [];
  const filteredActivityLogs = useMemo(
    () => activityLogs.filter((log) => !activityFilter || log.action === activityFilter),
    [activityFilter, activityLogs]
  );
  const activityPagination = usePagination(filteredActivityLogs, {
    pageSize: 10,
    resetKey: `${activityFilter}|${filteredActivityLogs.length}`
  });

  function getNextLessonPosition(courseId, excludeLessonId = '') {
    const courseLessons = lessonsByCourse.get(courseId || '') || [];
    return (
      courseLessons.reduce((maxPosition, lesson) => {
        if (excludeLessonId && (lesson.id === excludeLessonId || lesson.databaseId === excludeLessonId)) {
          return maxPosition;
        }

        const lessonPosition = Number(lesson.position || 0);
        return lessonPosition > maxPosition ? lessonPosition : maxPosition;
      }, 0) + 1
    );
  }

  function updateProfileDraft(field, value) {
    setProfileDraft((previous) => ({ ...previous, [field]: value }));
  }

  function updateCourseDraft(field, value) {
    setCourseDraft((previous) => ({ ...previous, [field]: value }));
  }

  function updateLessonDraft(field, value) {
    setLessonDraft((previous) => {
      if (field === 'courseId') {
        return {
          ...previous,
          courseId: value,
          position: String(getNextLessonPosition(String(value || ''), previous.id || previous.databaseId || ''))
        };
      }

      return { ...previous, [field]: value };
    });
  }

  function resetProfileDraft() {
    setProfileDraft(emptyProfileDraft);
  }

  function resetCourseDraft() {
    setCourseDraft(emptyCourseDraft);
    setCourseBannerError('');
    setUploadingCourseBanner(false);
  }

  function resetLessonDraft() {
    const defaultCourseId = getCourseKey(adminData.courses[0] || {}) || '';
    setLessonDraft({
      ...emptyLessonDraft,
      courseId: defaultCourseId,
      position: String(getNextLessonPosition(defaultCourseId))
    });
  }

  async function handleShiftLessonPosition(lesson, direction) {
    const courseLessons = lessonsByCourse.get(lesson.courseId || '') || [];
    const currentIndex = courseLessons.findIndex((item) => item.id === lesson.id && item.databaseId === lesson.databaseId);
    const targetIndex = currentIndex + direction;

    if (currentIndex < 0 || targetIndex < 0 || targetIndex >= courseLessons.length) {
      return;
    }

    const targetLesson = courseLessons[targetIndex];

    setSaving(true);
    setMessage({ type: '', text: '' });

    try {
      await saveAdminLesson({ ...lesson, position: Number(targetLesson.position || 0) });
      await saveAdminLesson({ ...targetLesson, position: Number(lesson.position || 0) });
      await reloadAdminData();
      setMessage({ type: 'success', text: 'Đã đổi vị trí bài học.' });
    } catch (error) {
      setMessage({ type: 'error', text: toFriendlyError(error, 'Chưa thể đổi vị trí bài học.') });
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveProfile(event) {
    event.preventDefault();
    setSaving(true);
    setMessage({ type: '', text: '' });

    try {
      await saveAdminProfile(profileDraft);
      await reloadAdminData();
      resetProfileDraft();
      setMessage({ type: 'success', text: 'Đã lưu hồ sơ người dùng.' });
    } catch (error) {
      setMessage({ type: 'error', text: toFriendlyError(error, 'Chưa thể lưu hồ sơ người dùng.') });
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteProfile(profile) {
    if (
      !await confirmDialog(
        `Xóa tài khoản "${profile.fullName || profile.email || 'không tên'}"?\n` +
          'Người này sẽ không đăng nhập được nữa. Thao tác này không thể hoàn tác.'
      )
    ) {
      return;
    }

    setSaving(true);
    setMessage({ type: '', text: '' });

    try {
      await deleteAdminProfile(profile.id);
      await reloadAdminData();
      setMessage({ type: 'success', text: `Đã xóa hồ sơ ${profile.fullName}.` });
    } catch (error) {
      setMessage({ type: 'error', text: toFriendlyError(error, 'Chưa thể xóa hồ sơ.') });
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveCourse(event) {
    event.preventDefault();
    setSaving(true);
    setMessage({ type: '', text: '' });

    try {
      await saveAdminCourse({
        ...courseDraft,
        price: normalizeVndAmount(courseDraft.price),
        tutoringPrice: normalizeVndAmount(courseDraft.tutoringPrice)
      });
      await reloadAdminData();
      resetCourseDraft();
      setMessage({ type: 'success', text: 'Đã lưu khóa học.' });
    } catch (error) {
      setMessage({ type: 'error', text: toFriendlyError(error, 'Chưa thể lưu khóa học.') });
    } finally {
      setSaving(false);
    }
  }

  async function handleCourseBannerChange(event) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    const errorMessage = validateImageFile(file);
    if (errorMessage) {
      setCourseBannerError(errorMessage);
      return;
    }

    setCourseBannerError('');
    setUploadingCourseBanner(true);

    try {
      const result = await uploadCourseImage(file, courseDraft.id || courseDraft.slug || courseDraft.title || 'course');
      if (result?.url) {
        updateCourseDraft('bannerUrl', result.url);
      } else {
        setCourseBannerError('Không tải được ảnh lên. Hãy kiểm tra bucket "course-images" đã được tạo.');
      }
    } catch (error) {
      setCourseBannerError(toFriendlyError(error, 'Đã xảy ra lỗi khi tải ảnh.'));
    } finally {
      setUploadingCourseBanner(false);
      event.target.value = '';
    }
  }

  async function handleDeleteCourse(course) {
    if (
      !await confirmDialog(
        `Xóa khóa học "${course.title}" cùng toàn bộ chương và bài học bên trong?\n` +
          'Học viên đã mua sẽ không vào học được khóa này nữa. Thao tác này không thể hoàn tác.'
      )
    ) {
      return;
    }

    setSaving(true);
    setMessage({ type: '', text: '' });

    try {
      await deleteAdminCourse(course);
      await reloadAdminData();
      setMessage({ type: 'success', text: `Đã xóa khóa ${course.title}.` });
    } catch (error) {
      setMessage({ type: 'error', text: toFriendlyError(error, 'Chưa thể xóa khóa học.') });
    } finally {
      setSaving(false);
    }
  }

  function handleTransferFromChange(nextTeacherId) {
    setTransferFromTeacherId(nextTeacherId);
    setTransferCourseKeys([]);

    if (nextTeacherId && nextTeacherId === transferToTeacherId) {
      setTransferToTeacherId('');
    }
  }

  function toggleTransferCourse(course) {
    const courseKey = getCourseKey(course);

    setTransferCourseKeys((current) =>
      current.includes(courseKey)
        ? current.filter((key) => key !== courseKey)
        : [...current, courseKey]
    );
  }

  function toggleAllTransferCourses() {
    setTransferCourseKeys((current) =>
      current.length === transferSourceCourses.length ? [] : transferSourceCourses.map(getCourseKey)
    );
  }

  async function handleTransferCourses(event) {
    event.preventDefault();

    if (!selectedTransferCourses.length || !transferToTeacherId) {
      return;
    }

    const receiverName = profileLookup.get(transferToTeacherId)?.fullName || 'giảng viên được chọn';
    const confirmed = await confirmDialog(
      `Bàn giao ${selectedTransferCourses.length} khóa học sang ${receiverName}?\n` +
        'Giảng viên đang phụ trách sẽ mất quyền sửa các khóa này ngay sau khi bàn giao.'
    );

    if (!confirmed) {
      return;
    }

    setTransferring(true);
    setMessage({ type: '', text: '' });

    try {
      const summary = await transferCourseOwnership({
        courses: selectedTransferCourses,
        fromTeacherId: transferFromTeacherId === UNASSIGNED_TEACHER_VALUE ? '' : transferFromTeacherId,
        toTeacherId: transferToTeacherId,
        includeExams: transferIncludeExams,
        includeAssignments: transferIncludeAssignments
      });

      void logActivity(auth.user?.id, 'transfer_course', transferToTeacherId, receiverName, {
        fromTeacherId: transferFromTeacherId === UNASSIGNED_TEACHER_VALUE ? null : transferFromTeacherId,
        courseTitles: selectedTransferCourses.map((course) => course.title),
        movedExams: summary.exams,
        movedAssignments: summary.assignments
      });

      await reloadAdminData();
      setTransferCourseKeys([]);

      const extras = [
        summary.exams ? `${summary.exams} đề thi` : '',
        summary.assignments ? `${summary.assignments} bài tập giao` : ''
      ].filter(Boolean);

      setMessage({
        type: 'success',
        text:
          `Đã bàn giao ${summary.courses} khóa học sang ${receiverName}` +
          (extras.length ? ` (kèm ${extras.join(' và ')}).` : '.')
      });
    } catch (error) {
      setMessage({ type: 'error', text: toFriendlyError(error, 'Chưa thể bàn giao khóa học.') });
    } finally {
      setTransferring(false);
    }
  }

  async function handleSaveLesson(event) {
    event.preventDefault();
    setSaving(true);
    setMessage({ type: '', text: '' });

    try {
      await saveAdminLesson({
        ...lessonDraft,
        position: Number(lessonDraft.position || 1)
      });
      await reloadAdminData();
      resetLessonDraft();
      setMessage({ type: 'success', text: 'Đã lưu bài học.' });
    } catch (error) {
      setMessage({ type: 'error', text: toFriendlyError(error, 'Chưa thể lưu bài học.') });
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteLesson(lesson) {
    if (!await confirmDialog(`Xóa bài học "${lesson.title}"? Thao tác này không thể hoàn tác.`)) {
      return;
    }

    setSaving(true);
    setMessage({ type: '', text: '' });

    try {
      await deleteAdminLesson(lesson);
      await reloadAdminData();
      setMessage({ type: 'success', text: `Đã xóa bài ${lesson.title}.` });
    } catch (error) {
      setMessage({ type: 'error', text: toFriendlyError(error, 'Chưa thể xóa bài học.') });
    } finally {
      setSaving(false);
    }
  }

  function updatePermission(role, permissionKey, checked) {
    setPermissionDraft((previous) =>
      previous.map((item) =>
        item.role === role
          ? {
              ...item,
              permissions: {
                ...item.permissions,
                [permissionKey]: checked
              }
            }
          : item
      )
    );
  }

  async function handleSavePermissions() {
    setSaving(true);
    setMessage({ type: '', text: '' });

    try {
      const nextPermissions = await saveRolePermissions(permissionDraft);
      setPermissionDraft(nextPermissions);
      await reloadAdminData();
      setMessage({ type: 'success', text: 'Đã cập nhật quyền hệ thống.' });
    } catch (error) {
      setMessage({ type: 'error', text: toFriendlyError(error, 'Chưa thể lưu quyền hệ thống.') });
    } finally {
      setSaving(false);
    }
  }

  async function handleApprovePayment(order) {
    setSaving(true);
    setMessage({ type: '', text: '' });

    try {
      await approvePaymentOrder(order, auth.session?.access_token);
      await reloadAdminData();
      setMessage({ type: 'success', text: `Đã mở khóa ${getCourseTitle(courseLookup, order.courseId)} cho học viên.` });
    } catch (error) {
      setMessage({ type: 'error', text: toFriendlyError(error, 'Chưa thể mở khóa đơn hàng.') });
    } finally {
      setSaving(false);
    }
  }

  async function handleRevokePayment(order) {
    setSaving(true);
    setMessage({ type: '', text: '' });

    try {
      await revokePaymentOrder(order, auth.session?.access_token);
      await reloadAdminData();
      setMessage({ type: 'success', text: `Đã đóng khóa ${getCourseTitle(courseLookup, order.courseId)} cho học viên.` });
    } catch (error) {
      setMessage({ type: 'error', text: toFriendlyError(error, 'Chưa thể đóng khóa đơn hàng.') });
    } finally {
      setSaving(false);
    }
  }

  function openConfirmation(order, action) {
    setConfirmationOrder(order);
    setConfirmationAction(action);
    setConfirmationInput('');
    setConfirmationPhrase(action === 'approve' ? 'MỞ KHÓA' : 'ĐÓNG KHÓA');
  }

  function closeConfirmation() {
    setConfirmationOrder(null);
    setConfirmationAction('');
    setConfirmationInput('');
    setConfirmationPhrase('');
  }

  async function confirmAction() {
    if (!confirmationOrder || !confirmationAction) {
      return;
    }

    if (confirmationInput.trim().toUpperCase() !== confirmationPhrase) {
      setMessage({ type: 'error', text: `Vui lòng nhập chính xác '${confirmationPhrase}' trước khi xác nhận.` });
      return;
    }

    if (confirmationAction === 'approve') {
      await handleApprovePayment(confirmationOrder);
    } else if (confirmationAction === 'revoke') {
      await handleRevokePayment(confirmationOrder);
    }

    closeConfirmation();
  }

  async function handleLessonVideoUpload(event) {
    const file = event.target.files?.[0];
    if (!file) return;

    const validationError = validateVideoFile(file);
    if (validationError) {
      setMessage({ type: 'error', text: validationError });
      event.target.value = '';
      return;
    }

    const lessonKey = lessonDraft.databaseId || lessonDraft.id || `draft-${Date.now()}`;
    setVideoUploading(true);
    setVideoUploadProgress(0);
    setMessage({ type: '', text: '' });

    try {
      const result = await uploadLessonVideo(file, lessonKey, setVideoUploadProgress);
      if (!result?.url) {
        throw new Error('Không tải được video lên. Kiểm tra mạng rồi thử lại — nếu vẫn lỗi, hãy báo quản trị viên.');
      }

      updateLessonDraft('videoUrl', result.url);
      setMessage({ type: 'success', text: 'Video đã được tải lên. Nhớ lưu bài học để giữ URL.' });
    } catch (uploadError) {
      setMessage({ type: 'error', text: toFriendlyError(uploadError, 'Tải video thất bại.') });
    } finally {
      setVideoUploading(false);
      setVideoUploadProgress(0);
      event.target.value = '';
    }
  }

  return (
    <DashboardShell
      title="Bảng điều khiển quản trị"
      description="Tổng hợp dữ liệu giảng viên, học viên, khóa học, bài học và quyền hệ thống trong một nơi."
      metrics={metrics}
      loading={loading}
    >
      {/* Tải hỏng thì các bảng bên dưới rỗng trông y hệt "chưa có dữ liệu" —
          phải nói rõ là lỗi và cho đường tải lại. */}
      {!loading && loadError ? (
        <section className="content-card content-card--enterprise">
          <span className="eyebrow">Lỗi tải dữ liệu</span>
          <h2>Chưa tải được dữ liệu quản trị</h2>
          <p role="alert">{loadError}</p>
          <p>Các bảng bên dưới đang trống vì chưa lấy được dữ liệu, không phải vì hệ thống không có dữ liệu.</p>
          <button type="button" className="button" onClick={() => void reloadAdminData()}>
            Thử lại
          </button>
        </section>
      ) : null}

      <section className="section">
        <div className="admin-console-layout">
          {/* Rail dựng giống hệt bên giảng viên: hai bảng điều khiển thao tác
              cùng một kiểu, học một lần dùng được cả hai. */}
          <aside className="content-card content-card--enterprise admin-console-rail">
            <div className="teacher-console-identity">
              <strong>{auth.user?.user_metadata?.full_name || 'Quản trị viên'}</strong>
              <span>Bảng điều khiển quản trị</span>
            </div>

            <DashboardSectionNav
              sections={adminNavSections}
              activeId={adminSection}
              onSelect={setAdminSection}
              label="Mục bảng điều khiển quản trị"
            />

            <button
              type="button"
              className="button-ghost teacher-console-secondary"
              onClick={() => void reloadAdminData()}
              disabled={loading}
            >
              {loading ? 'Đang tải...' : 'Tải lại dữ liệu'}
            </button>
          </aside>

          <div className="admin-console-main">

      {/* Mục "Thanh toán" và "Tổng quan" tự in thông báo trong khung của mình;
          các mục còn lại (người dùng, khóa & bài...) trước đây xóa/sửa xong
          không hiện gì, kể cả khi lỗi. */}
      {message.text && adminSection !== 'thanh-toan' && adminSection !== 'tong-quan' ? (
        <div
          ref={adminMessageRef}
          role={message.type === 'error' ? 'alert' : 'status'}
          className={`auth-message ${message.type === 'success' ? 'auth-message--success' : message.type === 'error' ? 'auth-message--error' : ''}`}
        >
          {message.text}
        </div>
      ) : null}

      {adminSection === 'de-thi' ? <AdminExamResultsPanel /> : null}

      {adminSection === 'hoan-hoc-phi' ? <AdminRefundPanel token={auth.session?.access_token} /> : null}

      {adminSection === 'combo' ? <AdminComboPanel courses={adminData.courses} /> : null}

      {adminSection === 'thanh-toan' ? (
        <section className="content-card content-card--enterprise admin-panel">
          <div className="section-head">
            <div>
              <span className="eyebrow">Thanh toán SePay</span>
              <h2>Đơn hàng và mở khóa tay</h2>
              <p>
                Tiền về đúng nội dung chuyển khoản là SePay mở khóa tự động. Bảng này để đối
                soát và xử lý tay các ca chuyển sai nội dung hoặc thiếu tiền.
              </p>
            </div>
            <span className="pill">{paymentReviewOrders.length} đơn</span>
          </div>

          {message.text ? (
            <div
              role={message.type === 'error' ? 'alert' : 'status'}
              className={`auth-message ${message.type === 'success' ? 'auth-message--success' : message.type === 'error' ? 'auth-message--error' : ''}`}
            >
              {message.text}
            </div>
          ) : null}

          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Học viên</th>
                  <th>Khóa học</th>
                  <th>Số tiền</th>
                  <th>Nội dung CK</th>
                  <th>Trạng thái</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {paymentPagination.pageItems.map((order) => {
                  const user = profileLookup.get(order.userId);
                  const course = courseLookup.get(order.courseId) || courseLookup.get(order.localCourseId);
                  const canApprove = ['pending', 'pending_payment', 'awaiting_admin'].includes(order.status);
                  const canRevoke = order.status === 'paid';
                  const isActionEnabled = canApprove || canRevoke;
                  const actionLabel = order.status === 'paid' ? 'Đóng khóa' : canApprove ? 'Mở khóa' : 'Chờ xác nhận';
                  const actionKey = order.status === 'paid' ? 'revoke' : 'approve';

                  return (
                    <tr key={order.id}>
                      <td data-label="Học viên">
                        <strong>{order.studentName || user?.fullName || 'Học viên'}</strong>
                        <span>{order.studentEmail || user?.email || order.userId}</span>
                      </td>
                      <td data-label="Khóa học">
                        {/* Mỗi khóa trong combo là một dòng; mở/đóng một dòng là cả combo. */}
                        {course?.title || order.courseTitle || order.courseId}
                        {order.comboGroup ? <span className="pill">Combo</span> : null}
                        {order.withTutoring ? <span className="pill">Dạy kèm</span> : null}
                      </td>
                      <td data-label="Số tiền">{formatMoney(order.amount)}</td>
                      <td data-label="Nội dung CK">{order.transferCode || (order.comboGroup ? 'Chung mã combo' : order.id)}</td>
                      <td data-label="Trạng thái">
                        <span className={`pill ${order.status === 'paid' ? 'pill--success' : ''}`}>
                          {paymentStatusLabels[order.status] || order.status}
                        </span>
                      </td>
                      <td data-label="Thao tác">
                        <button
                          type="button"
                          className="button-ghost"
                          disabled={!isActionEnabled || saving}
                          onClick={() => openConfirmation(order, actionKey)}
                        >
                          {actionLabel}
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {paymentReviewOrders.length === 0 ? (
                  <tr><td colSpan={6} className="empty-state">Chưa có yêu cầu thanh toán cần xử lý.</td></tr>
                ) : null}
              </tbody>
            </table>
          </div>

          <PaginationControls {...paymentPagination} label="đơn hàng" />

        </section>
      ) : null}

      {confirmationOrder ? ReactDOM.createPortal(
        <div className="payment-screen" role="dialog" aria-modal="true" aria-label="Xác nhận hành động mở/đóng khóa">
          <button type="button" className="payment-screen__backdrop" onClick={closeConfirmation} aria-label="Đóng xác nhận" />
          <div className="payment-screen__panel content-card content-card--enterprise">
            <div className="section-head">
              <div>
                <span className="eyebrow">Xác nhận hành động</span>
                <h2>{confirmationAction === 'approve' ? 'Xác nhận mở khóa' : 'Xác nhận đóng khóa'}</h2>
              </div>
            </div>
            <div className="section-content">
              <p>
                Bạn có chắc chắn {confirmationAction === 'approve' ? 'mở khóa' : 'đóng khóa'} khóa học
                <strong> {confirmationCourseTitle} </strong> cho học viên
                <strong> {confirmationStudentName} </strong> không?
              </p>
              <p style={{ marginTop: '0.75rem', color: 'var(--color-error)' }}>
                Hành động này là vĩnh viễn và sẽ {confirmationAction === 'revoke' ? 'xóa quyền truy cập khoá học' : 'cấp quyền truy cập khoá học'}.
              </p>
              {confirmationOrder.comboGroup ? (
                <p style={{ marginTop: '0.5rem' }}>
                  Đơn này thuộc một combo — thao tác sẽ áp dụng cho <strong>tất cả khóa trong combo</strong> của học viên.
                </p>
              ) : null}
              <div style={{ marginTop: '1rem' }}>
                <label htmlFor="confirmation-input" style={{ display: 'block', marginBottom: '0.5rem' }}>
                  Nhập <strong>{confirmationPhrase}</strong> để xác nhận:
                </label>
                <input
                  id="confirmation-input"
                  className="text-control"
                  type="text"
                  value={confirmationInput}
                  onChange={(event) => setConfirmationInput(event.target.value)}
                  placeholder={confirmationPhrase}
                  style={{ width: '100%', maxWidth: '420px' }}
                />
              </div>
            </div>
            <div className="section-actions" style={{ display: 'flex', gap: '0.75rem', marginTop: '1rem' }}>
              <button
                type="button"
                className="button teacher-console-primary"
                onClick={confirmAction}
                disabled={saving || confirmationInput.trim().toUpperCase() !== confirmationPhrase}
              >
                Có, {confirmationAction === 'approve' ? 'mở khóa' : 'đóng khóa'}
              </button>
              <button type="button" className="button-ghost" onClick={closeConfirmation} disabled={saving}>
                Hủy
              </button>
            </div>
          </div>
        </div>,
        document.body
      ) : null}

      {/* ── Tab: Người dùng ── */}
      {adminSection === 'nguoi-dung' ? (
        <section className="content-card content-card--enterprise">
          <div className="section-head">
            <div>
              <span className="eyebrow">Quản lý người dùng</span>
              <h2>Đăng ký &amp; mua hàng</h2>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem' }}>
              <AdminCreateAccountPanel
                courses={adminData.courses}
                accessToken={auth.session?.access_token}
                onCreated={() => void reloadAdminData()}
              />
              <button
                type="button"
                className="button button-ghost"
                onClick={() => exportAdminRegistrationsToExcel(filteredUsers, studentRoster)}
                title="Xuất Excel gộp người dùng + đăng ký/mua hàng"
              >
                ⬇ Xuất Excel
              </button>
            </div>
          </div>

          <div className="student-filter-bar">
            <input
              type="search"
              className="student-filter-bar__search"
              placeholder="Tìm theo tên, SĐT hoặc email..."
              value={userSearch}
              onChange={(event) => setUserSearch(event.target.value)}
            />
            <select
              className="admin-filter-select"
              value={userFilter}
              onChange={(e) => setUserFilter(e.target.value)}
            >
              <option value="all">Tất cả</option>
              <option value="purchased">Đã mua</option>
              <option value="not_purchased">Chưa mua</option>
              <option value="student">Học viên</option>
              <option value="teacher">Giảng viên</option>
              <option value="admin">Quản trị</option>
            </select>
            <label className="student-filter-bar__select">
              <span>Khóa học</span>
              <select value={userCourseFilter} onChange={(event) => setUserCourseFilter(event.target.value)}>
                <option value="all">Tất cả khóa</option>
                {userCourseOptions.map((course) => (
                  <option key={course.id} value={course.id}>
                    {course.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="student-filter-bar__date">
              <span>Từ ngày</span>
              <input type="date" value={userStartDate} onChange={(event) => setUserStartDate(event.target.value)} />
            </label>
            <label className="student-filter-bar__date">
              <span>Đến ngày</span>
              <input type="date" value={userEndDate} onChange={(event) => setUserEndDate(event.target.value)} />
            </label>
            {hasActiveUserFilters ? (
              <button type="button" className="button-ghost student-filter-bar__clear" onClick={clearUserFilters}>
                Xóa lọc
              </button>
            ) : null}
          </div>

          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Họ tên</th>
                  <th>Email</th>
                  <th>SĐT</th>
                  <th>Vai trò</th>
                  <th>Ngày đăng ký</th>
                  <th>Khóa gần nhất</th>
                  <th>Buổi học</th>
                  <th>Hạn gói</th>
                  <th>Trạng thái</th>
                  <th>Chi tiết</th>
                </tr>
              </thead>
              <tbody>
                {usersPagination.pageItems.map((u) => {
                  const enrollments = enrollmentsByUserId.get(u.id) || [];
                  const latest = enrollments[0] || null;
                  const packageStatus = latest ? getPackageStatus(latest) : null;

                  return (
                    <tr key={u.id}>
                      <td data-label="Họ tên">{u.fullName || '—'}</td>
                      <td data-label="Email">{getDisplayLogin(u.email)}</td>
                      <td data-label="SĐT">{u.phone || '—'}</td>
                      <td data-label="Vai trò"><span className="pill">{u.role}</span></td>
                      <td data-label="Ngày đăng ký">{u.createdAt ? new Date(u.createdAt).toLocaleDateString('vi-VN') : '—'}</td>
                      <td data-label="Khóa gần nhất">
                        {latest ? latest.courseTitle : '—'}
                        {enrollments.length > 1 ? <small> +{enrollments.length - 1} khóa khác</small> : null}
                      </td>
                      <td data-label="Buổi học">
                        {latest
                          ? latest.sessionsTotal === null || latest.sessionsTotal === undefined
                            ? `${latest.sessionsUsed} buổi (không giới hạn)`
                            : `${latest.sessionsUsed}/${latest.sessionsTotal} buổi`
                          : '—'}
                      </td>
                      <td data-label="Hạn gói">
                        {packageStatus ? (
                          <span className={`package-status-badge package-status-badge--${packageStatus}`}>
                            {getPackageStatusLabel(packageStatus)}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td data-label="Trạng thái">
                        <span className={`pill ${enrollments.length > 0 ? 'pill--success' : ''}`}>
                          {enrollments.length > 0 ? `Đã mua (${enrollments.length} khóa)` : 'Chưa mua'}
                        </span>
                      </td>
                      <td data-label="Chi tiết">
                        {enrollments.length > 0 ? (
                          <button type="button" className="button-ghost" onClick={() => setDetailUserId(u.id)}>
                            Xem chi tiết
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
                {filteredUsers.length === 0 ? (
                  <tr><td colSpan={10} className="empty-state">Không có dữ liệu người dùng.</td></tr>
                ) : null}
              </tbody>
            </table>
          </div>
          <PaginationControls {...usersPagination} label="người dùng" />
        </section>
      ) : null}

      {detailUser ? (
        <div className="payment-screen" role="dialog" aria-modal="true" aria-label={`Chi tiết gói đã mua của ${detailUser.fullName || detailUser.email}`}>
          <button type="button" className="payment-screen__backdrop" onClick={() => setDetailUserId('')} aria-label="Đóng chi tiết" />
          <div className="payment-screen__panel content-card content-card--enterprise">
            <div className="section-head">
              <div>
                <span className="eyebrow">Chi tiết các gói đã mua</span>
                <h2>{detailUser.fullName || detailUser.email}</h2>
              </div>
              <button type="button" className="button-ghost" onClick={() => setDetailUserId('')}>
                Đóng
              </button>
            </div>
            <p style={{ color: 'var(--muted)' }}>
              {getDisplayLogin(detailUser.email)} · {detailUser.phone || 'Chưa có SĐT'}
            </p>
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Khóa học</th>
                    <th>Ngày vào học</th>
                    <th>Buổi học</th>
                    <th>Hạn gói</th>
                  </tr>
                </thead>
                <tbody>
                  {detailEnrollments.map((enrollment) => {
                    const status = getPackageStatus(enrollment);
                    return (
                      <tr key={`${enrollment.studentId}-${enrollment.courseId}`}>
                        <td data-label="Khóa học">{enrollment.courseTitle}</td>
                        <td data-label="Ngày vào học">{new Date(enrollment.enrolledAt).toLocaleDateString('vi-VN')}</td>
                        <td data-label="Buổi học">
                          {enrollment.sessionsTotal === null || enrollment.sessionsTotal === undefined
                            ? `${enrollment.sessionsUsed} buổi (không giới hạn)`
                            : `${enrollment.sessionsUsed}/${enrollment.sessionsTotal} buổi · còn ${enrollment.sessionsRemaining}`}
                        </td>
                        <td data-label="Hạn gói">
                          <span className={`package-status-badge package-status-badge--${status}`}>
                            {getPackageStatusLabel(status)}
                          </span>
                          {enrollment.expiresAt ? (
                            <small style={{ display: 'block', color: 'var(--muted)' }}>
                              {new Date(enrollment.expiresAt).toLocaleDateString('vi-VN')}
                            </small>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}

      {/* ── Tab: Lịch sử hoạt động ── */}
      {adminSection === 'he-thong' ? (
        <section className="content-card content-card--enterprise">
          <div className="section-head">
            <div>
              <span className="eyebrow">Theo dõi hành vi</span>
              <h2>Lịch sử hoạt động người dùng</h2>
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
              <select
                className="admin-filter-select"
                value={activityFilter}
                onChange={(e) => setActivityFilter(e.target.value)}
              >
                <option value="">Tất cả hành động</option>
                <option value="login">Đăng nhập</option>
                <option value="signup">Đăng ký</option>
                <option value="view_lesson">Xem bài học</option>
                <option value="complete_lesson">Hoàn thành bài</option>
                <option value="complete_exercise">Làm bài tập</option>
                <option value="purchase">Mua khóa học</option>
                <option value="transfer_course">Bàn giao khóa học</option>
              </select>
              <button
                type="button"
                className="button button-ghost"
                onClick={() => loadActivityLogs()}
                disabled={activityLoading}
              >
                ↺ Làm mới
              </button>
              <button
                type="button"
                className="button button-ghost"
                onClick={() => exportActivityToExcel(activityLogs, usersWithOrders.profiles)}
                title="Xuất Excel lịch sử hoạt động"
              >
                ⬇ Xuất Excel
              </button>
            </div>
          </div>

          {activityLoading ? <p>Đang tải lịch sử...</p> : null}

          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Người dùng</th>
                  <th>Hành động</th>
                  <th>Nội dung</th>
                  <th>Thời gian</th>
                </tr>
              </thead>
              <tbody>
                {activityPagination.pageItems
                  .map((log) => {
                    const user = usersWithOrders.profiles.find((u) => u.id === log.user_id);
                    const actionLabel = {
                      login: 'Đăng nhập', logout: 'Đăng xuất', signup: 'Đăng ký',
                      view_lesson: 'Xem bài học', complete_lesson: 'Hoàn thành bài',
                      complete_exercise: 'Làm bài tập', purchase: 'Mua khóa học',
                      view_course: 'Xem khóa học', transfer_course: 'Bàn giao khóa học',
                    }[log.action] || log.action;
                    return (
                      <tr key={log.id}>
                        <td data-label="Người dùng">{user ? `${user.fullName} (${getDisplayLogin(user.email)})` : log.user_id?.slice(0, 8)}</td>
                        <td data-label="Hành động"><span className="exercise-chip">{actionLabel}</span></td>
                        <td data-label="Nội dung">{log.target_title || log.target_id || '—'}</td>
                        <td data-label="Thời gian">{log.created_at ? new Date(log.created_at).toLocaleString('vi-VN') : '—'}</td>
                      </tr>
                    );
                  })}
                {filteredActivityLogs.length === 0 && !activityLoading ? (
                  <tr><td colSpan={4} className="empty-state">Chưa có lịch sử hoạt động.</td></tr>
                ) : null}
              </tbody>
            </table>
          </div>
          <PaginationControls {...activityPagination} label="hoạt động" />
        </section>
      ) : null}

      {/* ── Tab: Tổng quan (original content) ── */}
      {adminSection === 'tong-quan' ? (
      <>
      <section className="content-card content-card--enterprise admin-overview">
        <div className="section-head">
          <div>
            <span className="eyebrow">Trung tâm quản trị</span>
            <h2>Tổng quan vận hành</h2>
          </div>
          <span className="pill">
            {loading
              ? 'Đang tải'
              : adminData.mode === 'supabase'
                ? 'Dữ liệu máy chủ'
                : adminData.mode === 'supabase-partial'
                  ? 'Thiếu một phần dữ liệu máy chủ'
                  : 'Dữ liệu trên máy (chưa nối máy chủ)'}
          </span>
        </div>

        {message.text ? (
          <div
            role={message.type === 'success' ? 'status' : 'alert'}
            className={`auth-message ${message.type === 'success' ? 'auth-message--success' : ''}`}
          >
            {message.text}
          </div>
        ) : null}

        <div className="admin-summary-grid">
          <article>
            <span>Doanh thu đã thanh toán</span>
            <strong>{formatMoney(revenue)}</strong>
          </article>
          <article>
            <span>Giao dịch paid</span>
            <strong>{paidOrders.length}</strong>
          </article>
          <article>
            <span>Bài đã hoàn thành</span>
            <strong>{adminData.progress.filter((item) => item.completed).length}</strong>
          </article>
          <article>
            <span>Nhiệm vụ giảng viên</span>
            <strong>{adminData.assignments.length}</strong>
          </article>
        </div>

        <div className="admin-overview-actions">
          <button type="button" className="button button-ghost" onClick={() => setAdminTab('users')}>
            ⬇ Xuất Excel đăng ký &amp; mua hàng (tab Người dùng)
          </button>
        </div>
      </section>

      </>
      ) : null}

      {adminSection === 'nguoi-dung' ? (
      <>
      <section className="section admin-management-grid">
        <form className="content-card content-card--enterprise dashboard-form admin-panel" onSubmit={handleSaveProfile}>
          <div className="section-head">
            <div>
              <span className="eyebrow">Người dùng</span>
              <h2>Thêm / sửa học viên, giảng viên, quản trị viên</h2>
            </div>
            <button type="button" className="button-ghost" onClick={resetProfileDraft}>
              Tạo mới
            </button>
          </div>

          <div className="dashboard-form__grid">
            <label className="auth-field">
              <span>Họ tên</span>
              <input value={profileDraft.fullName} onChange={(event) => updateProfileDraft('fullName', event.target.value)} />
            </label>
            <label className="auth-field">
              <span>Email</span>
              <input type="email" value={profileDraft.email} onChange={(event) => updateProfileDraft('email', event.target.value)} />
            </label>
            <label className="auth-field">
              <span>Số điện thoại</span>
              <input type="tel" value={profileDraft.phone} onChange={(event) => updateProfileDraft('phone', event.target.value)} />
            </label>
            <label className="auth-field">
              <span>Vai trò</span>
              <select value={profileDraft.role} onChange={(event) => updateProfileDraft('role', event.target.value)}>
                <option value="student">Học viên</option>
                <option value="teacher">Giảng viên</option>
                <option value="admin">Quản trị</option>
              </select>
            </label>
            <label className="auth-field">
              <span>Avatar URL</span>
              <input value={profileDraft.avatarUrl} onChange={(event) => updateProfileDraft('avatarUrl', event.target.value)} />
            </label>
          </div>

          <button type="submit" className="button dashboard-submit" disabled={saving || !profileDraft.fullName.trim()}>
            {profileDraft.id ? 'Cập nhật người dùng' : 'Thêm người dùng'}
          </button>

          <small className="admin-note">
            Thêm người dùng trong trình duyệt tạo hồ sơ quản trị. Tạo/xóa tài khoản đăng nhập Auth thật cần Edge Function dùng service-role.
          </small>
        </form>

        <div className="content-card content-card--enterprise admin-panel">
          <div className="section-head">
            <div>
              <span className="eyebrow">Tổng hợp người dùng</span>
              <h2>Học viên, giảng viên và quản trị viên</h2>
            </div>
            <span className="pill">{profiles.length} hồ sơ</span>
          </div>

          <AdminDataTable
            columns={['Tên', 'Email', 'SĐT', 'Vai trò', 'Nguồn', 'Thao tác']}
            rows={profiles}
            emptyText="Chưa có hồ sơ người dùng."
            renderRow={(profile) => (
              <tr key={profile.id}>
                <td>{profile.fullName}</td>
                <td>{getDisplayLogin(profile.email) || 'Chưa có email'}</td>
                <td>{profile.phone || 'Chưa có SĐT'}</td>
                <td>{adminRoleLabels[profile.role] || profile.role}</td>
                <td>{profile.source || 'supabase'}</td>
                <td>
                  <div className="admin-row-actions">
                    <button type="button" className="button-ghost" onClick={() => setProfileDraft(profile)}>
                      Sửa
                    </button>
                    <button
                      type="button"
                      className="button-ghost danger"
                      disabled={profile.id === auth.user?.id || saving}
                      onClick={() => handleDeleteProfile(profile)}
                    >
                      Xóa
                    </button>
                  </div>
                </td>
              </tr>
            )}
          />
        </div>
      </section>

      <section className="section">
        <form className="content-card content-card--enterprise dashboard-form admin-panel" onSubmit={handleTransferCourses}>
          <div className="section-head">
            <div>
              <span className="eyebrow">Bàn giao</span>
              <h2>Chuyển khóa học sang giảng viên khác</h2>
            </div>
            <span className="pill">{selectedTransferCourses.length} khóa đã chọn</span>
          </div>

          <p className="admin-note">
            Dùng khi giảng viên nghỉ việc hoặc đổi người phụ trách: chọn giảng viên cũ, tick những khóa cần chuyển rồi
            chọn người nhận. Người nhận quản lý toàn bộ chương, bài học, câu hỏi và bộ thẻ của khóa; người cũ mất quyền
            sửa ngay. Học viên đã mua và tiến độ học không bị ảnh hưởng.
          </p>

          <div className="dashboard-form__grid">
            <label className="auth-field">
              <span>Giảng viên đang phụ trách</span>
              <select
                value={transferFromTeacherId}
                onChange={(event) => handleTransferFromChange(event.target.value)}
              >
                <option value="">-- Chọn giảng viên --</option>
                {teachers.map((teacher) => (
                  <option key={teacher.id} value={teacher.id}>
                    {teacher.fullName}
                  </option>
                ))}
                <option value={UNASSIGNED_TEACHER_VALUE}>Khóa chưa gắn giảng viên</option>
              </select>
            </label>
            <label className="auth-field">
              <span>Giảng viên nhận bàn giao</span>
              <select value={transferToTeacherId} onChange={(event) => setTransferToTeacherId(event.target.value)}>
                <option value="">-- Chọn giảng viên --</option>
                {teachers
                  .filter((teacher) => teacher.id !== transferFromTeacherId)
                  .map((teacher) => (
                    <option key={teacher.id} value={teacher.id}>
                      {teacher.fullName}
                    </option>
                  ))}
              </select>
            </label>
          </div>

          {transferFromTeacherId ? (
            <div className="admin-transfer-picker">
              <div className="admin-transfer-picker__head">
                <strong>Khóa học của giảng viên này ({transferSourceCourses.length})</strong>
                {transferSourceCourses.length ? (
                  <button type="button" className="button-ghost" onClick={toggleAllTransferCourses}>
                    {transferCourseKeys.length === transferSourceCourses.length ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
                  </button>
                ) : null}
              </div>

              {transferSourceCourses.length ? (
                <div className="admin-transfer-list">
                  {transferSourceCourses.map((course) => (
                    <label key={getCourseKey(course)} className="admin-transfer-item">
                      <input
                        type="checkbox"
                        checked={transferCourseKeys.includes(getCourseKey(course))}
                        onChange={() => toggleTransferCourse(course)}
                      />
                      <span>
                        <strong>{course.title}</strong>
                        <small>
                          {course.slug} · {COURSE_STATUS_LABELS[course.status] || course.status} · {lessonsByCourse.get(getCourseKey(course))?.length || 0} bài
                        </small>
                      </span>
                    </label>
                  ))}
                </div>
              ) : (
                <p className="admin-note">Giảng viên này chưa phụ trách khóa học nào.</p>
              )}
            </div>
          ) : (
            <p className="admin-note">Chọn giảng viên đang phụ trách để xem danh sách khóa có thể bàn giao.</p>
          )}

          <div className="admin-transfer-options">
            <label className="admin-checkbox">
              <input
                type="checkbox"
                checked={transferIncludeExams}
                disabled={transferFromTeacherId === UNASSIGNED_TEACHER_VALUE}
                onChange={(event) => setTransferIncludeExams(event.target.checked)}
              />
              <span>Chuyển cả đề thi gắn với khóa</span>
            </label>
            <label className="admin-checkbox">
              <input
                type="checkbox"
                checked={transferIncludeAssignments}
                disabled={transferFromTeacherId === UNASSIGNED_TEACHER_VALUE}
                onChange={(event) => setTransferIncludeAssignments(event.target.checked)}
              />
              <span>Chuyển cả bài tập đã giao của khóa</span>
            </label>
          </div>

          <button
            type="submit"
            className="button dashboard-submit"
            disabled={transferring || !selectedTransferCourses.length || !transferToTeacherId}
          >
            {transferring
              ? 'Đang bàn giao...'
              : selectedTransferCourses.length
                ? `Bàn giao ${selectedTransferCourses.length} khóa học`
                : 'Bàn giao khóa học'}
          </button>
        </form>
      </section>

      </>
      ) : null}

      {adminSection === 'khoa-bai' ? (
      <>
      <section className="section admin-management-grid">
        <form className="content-card content-card--enterprise dashboard-form admin-panel" onSubmit={handleSaveCourse}>
          <div className="section-head">
            <div>
              <span className="eyebrow">Khóa học</span>
              <h2>Thêm / sửa / xóa khóa học</h2>
            </div>
            <button type="button" className="button-ghost" onClick={resetCourseDraft}>
              Tạo mới
            </button>
          </div>

          <div className="dashboard-form__grid">
            <label className="auth-field">
              <span>Tên khóa</span>
              <input value={courseDraft.title} onChange={(event) => updateCourseDraft('title', event.target.value)} />
            </label>
            <label className="auth-field">
              <span>Slug</span>
              <input value={courseDraft.slug} onChange={(event) => updateCourseDraft('slug', event.target.value)} placeholder="tu-dong-neu-bo-trong" />
            </label>
            <label className="auth-field">
              <span>Giảng viên phụ trách</span>
              <select value={courseDraft.teacherId} onChange={(event) => updateCourseDraft('teacherId', event.target.value)}>
                <option value="">Chưa gắn giảng viên</option>
                {teachers.map((teacher) => (
                  <option key={teacher.id} value={teacher.id}>
                    {teacher.fullName}
                  </option>
                ))}
              </select>
            </label>
            <label className="auth-field">
              <span>Trạng thái</span>
              <select value={courseDraft.status} onChange={(event) => updateCourseDraft('status', event.target.value)}>
                <option value="draft">Nháp</option>
                <option value="published">Công khai</option>
                <option value="hidden">Ẩn</option>
              </select>
            </label>
            <label className="auth-field">
              <span>Giá VND</span>
              <input type="number" min="0" step="1000" value={courseDraft.price} onChange={(event) => updateCourseDraft('price', event.target.value)} />
            </label>
            <label className="auth-field">
              <span>Giá khóa học cùng giảng viên (VND)</span>
              <input
                type="number"
                min="0"
                step="1000"
                value={courseDraft.tutoringPrice}
                onChange={(event) => updateCourseDraft('tutoringPrice', event.target.value)}
                placeholder="Bỏ trống nếu không bán gói cùng giảng viên"
              />
            </label>
            <div className="auth-field auth-field--full">
              <span>Ảnh đại diện (banner)</span>
              <input
                type="file"
                accept="image/jpeg, image/png, image/webp, image/gif"
                onChange={handleCourseBannerChange}
                disabled={uploadingCourseBanner}
              />
              <small style={{ color: 'var(--muted)', lineHeight: 1.5 }}>
                Ảnh này sẽ hiển thị ở đầu thẻ khóa học cho học viên. Có thể tải file lên hoặc dán link ảnh bên dưới.
              </small>
              {uploadingCourseBanner ? <span className="upload-progress">Đang tải ảnh lên...</span> : null}
              {courseBannerError ? <span className="error-message" style={{ color: 'var(--error)' }}>{courseBannerError}</span> : null}
              <input
                value={courseDraft.bannerUrl}
                onChange={(event) => updateCourseDraft('bannerUrl', event.target.value)}
                placeholder="Dán URL ảnh nếu muốn dùng link"
              />
              {courseDraft.bannerUrl ? (
                <div style={{ marginTop: '0.75rem', display: 'grid', gap: '0.5rem' }}>
                  <img
                    src={supabaseImageUrl(courseDraft.bannerUrl, { width: 800 })}
                    onError={handleRemoteImageError(courseDraft.bannerUrl)}
                    alt="Banner Preview"
                    loading="lazy"
                    decoding="async"
                    style={{ width: '100%', maxHeight: '180px', objectFit: 'cover', borderRadius: 'var(--radius)' }}
                  />
                  <button
                    type="button"
                    className="button-ghost"
                    onClick={() => updateCourseDraft('bannerUrl', '')}
                    style={{ width: 'fit-content' }}
                  >
                    Xóa ảnh
                  </button>
                </div>
              ) : null}
            </div>
            <label className="auth-field auth-field--full">
              <span>Mô tả</span>
              <textarea rows="3" value={courseDraft.description} onChange={(event) => updateCourseDraft('description', event.target.value)} />
            </label>
          </div>

          <button type="submit" className="button dashboard-submit" disabled={saving || !courseDraft.title.trim()}>
            {courseDraft.id ? 'Cập nhật khóa học' : 'Thêm khóa học'}
          </button>
        </form>

        <div className="content-card content-card--enterprise admin-panel">
          <div className="section-head">
            <div>
              <span className="eyebrow">Danh sách khóa</span>
              <h2>Khóa học toàn hệ thống</h2>
            </div>
            <span className="pill">{adminData.courses.length} khóa</span>
          </div>

          <AdminDataTable
            columns={['Khóa', 'Giảng viên', 'Giá', 'Trạng thái', 'Thao tác']}
            rows={adminData.courses}
            emptyText="Chưa có khóa học."
            renderRow={(course) => (
              <tr key={`${course.id}-${course.databaseId}`}>
                <td>
                  <strong>{course.title}</strong>
                  <span>{course.slug}</span>
                </td>
                <td>{profileLookup.get(course.teacherId)?.fullName || 'Chưa gắn'}</td>
                <td>{formatMoney(course.price)}</td>
                <td>{COURSE_STATUS_LABELS[course.status] || course.status}</td>
                <td>
                  <div className="admin-row-actions">
                    <button type="button" className="button-ghost" onClick={() => setCourseDraft({ ...emptyCourseDraft, ...course })}>
                      Sửa
                    </button>
                    <button type="button" className="button-ghost danger" disabled={saving} onClick={() => handleDeleteCourse(course)}>
                      Xóa
                    </button>
                  </div>
                </td>
              </tr>
            )}
          />
        </div>
      </section>

      <section className="section admin-management-grid">
        <form className="content-card content-card--enterprise dashboard-form admin-panel" onSubmit={handleSaveLesson}>
          <div className="section-head">
            <div>
              <span className="eyebrow">Bài học</span>
              <h2>Thay đổi, thêm, sửa, xóa bài học</h2>
            </div>
            <button type="button" className="button-ghost" onClick={resetLessonDraft}>
              Tạo mới
            </button>
          </div>

          <div className="dashboard-form__grid">
            <label className="auth-field">
              <span>Khóa học</span>
              <select value={lessonDraft.courseId} onChange={(event) => updateLessonDraft('courseId', event.target.value)}>
                <option value="">Chọn khóa học</option>
                {adminData.courses.map((course) => (
                  <option key={`${course.id}-${course.databaseId}`} value={getCourseKey(course)}>
                    {course.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="auth-field">
              <span>Tên bài học</span>
              <input value={lessonDraft.title} onChange={(event) => updateLessonDraft('title', event.target.value)} />
            </label>
            <label className="auth-field">
              <span>Thứ tự</span>
              <input type="number" min="1" value={lessonDraft.position} onChange={(event) => updateLessonDraft('position', event.target.value)} />
            </label>
            <label className="auth-field">
              <span>Video URL</span>
              <input value={lessonDraft.videoUrl} onChange={(event) => updateLessonDraft('videoUrl', event.target.value)} />
            </label>
            <label className="auth-field auth-field--full">
              <span>Tải video lên Storage</span>
              <div className="admin-upload-field">
                <input
                  ref={videoUploadRef}
                  type="file"
                  accept="video/mp4,video/webm,video/quicktime,video/x-matroska"
                  onChange={handleLessonVideoUpload}
                  disabled={videoUploading || saving}
                />
                {videoUploading ? (
                  <div className="admin-upload-progress">
                    <span>Đang tải video... {videoUploadProgress}%</span>
                    <div className="meter">
                      <span style={{ width: `${videoUploadProgress}%` }} />
                    </div>
                  </div>
                ) : (
                  <small className="admin-note">MP4, WebM, MOV, MKV — tối đa 500MB. URL sẽ tự điền sau khi tải xong.</small>
                )}
              </div>
            </label>
            <label className="auth-field auth-field--full">
              <span>Nội dung bài</span>
              <textarea rows="4" value={lessonDraft.content} onChange={(event) => updateLessonDraft('content', event.target.value)} />
            </label>
            <label className="admin-checkbox">
              <input
                type="checkbox"
                checked={lessonDraft.isPreview}
                onChange={(event) => updateLessonDraft('isPreview', event.target.checked)}
              />
              <span>Cho xem thử</span>
            </label>
          </div>

          <button type="submit" className="button dashboard-submit" disabled={saving || !lessonDraft.title.trim() || !lessonDraft.courseId}>
            {lessonDraft.id ? 'Cập nhật bài học' : 'Thêm bài học'}
          </button>
        </form>

        <div className="content-card content-card--enterprise admin-panel">
          <div className="section-head">
            <div>
              <span className="eyebrow">Danh sách bài</span>
              <h2>Bài học theo khóa</h2>
            </div>
            <span className="pill">{adminData.lessons.length} bài</span>
          </div>

          <AdminDataTable
            columns={['Bài học', 'Khóa', 'Thứ tự', 'Xem thử', 'Thao tác']}
            rows={lessonRows}
            emptyText="Chưa có bài học."
            renderRow={(lesson) => (
              <tr key={`${lesson.id}-${lesson.databaseId}`}>
                <td>
                  <strong>{lesson.title}</strong>
                  <span>{lesson.content ? `${lesson.content.slice(0, 64)}...` : 'Chưa có nội dung'}</span>
                </td>
                <td>{getCourseTitle(courseLookup, lesson.courseId)}</td>
                <td>{lesson.position}</td>
                <td>{lesson.isPreview ? 'Có' : 'Không'}</td>
                <td>
                  <div className="admin-row-actions">
                    <button
                      type="button"
                      className="button-ghost"
                      disabled={saving || lesson.position <= 1}
                      onClick={() => handleShiftLessonPosition(lesson, -1)}
                    >
                      Lên
                    </button>
                    <button
                      type="button"
                      className="button-ghost"
                      disabled={saving || lesson.position >= (lessonsByCourse.get(lesson.courseId || '') || []).length}
                      onClick={() => handleShiftLessonPosition(lesson, 1)}
                    >
                      Xuống
                    </button>
                    <button
                      type="button"
                      className="button-ghost"
                      onClick={() =>
                        setLessonDraft({
                          ...emptyLessonDraft,
                          courseId: lesson.courseId,
                          position: String(Number(lesson.position || 0) + 1)
                        })
                      }
                    >
                      Thêm sau
                    </button>
                    <button
                      type="button"
                      className="button-ghost"
                      onClick={() => setLessonDraft({ ...emptyLessonDraft, ...lesson })}
                    >
                      Sửa
                    </button>
                    <button type="button" className="button-ghost danger" disabled={saving} onClick={() => handleDeleteLesson(lesson)}>
                      Xóa
                    </button>
                  </div>
                </td>
              </tr>
            )}
          />
        </div>
      </section>

      </>
      ) : null}

      {adminSection === 'nguoi-dung' ? (
      <section className="section split-layout">
        <div className="content-card content-card--enterprise admin-panel">
          <div className="section-head">
            <div>
              <span className="eyebrow">Thông tin giảng viên</span>
              <h2>Tất cả giảng viên và nội dung phụ trách</h2>
            </div>
            <span className="pill">{teacherSummary.length} giảng viên</span>
          </div>

          <AdminDataTable
            columns={['Giảng viên', 'Email', 'Khóa', 'Bài giao', 'Công khai']}
            rows={teacherSummary}
            emptyText="Chưa có giảng viên."
            renderRow={(teacher) => (
              <tr key={teacher.id}>
                <td>{teacher.fullName}</td>
                <td>{teacher.email || 'Chưa có email'}</td>
                <td>{teacher.coursesCount}</td>
                <td>{teacher.assignmentsCount}</td>
                <td>{teacher.publishedCount}</td>
              </tr>
            )}
          />
        </div>

        <div className="content-card content-card--enterprise admin-panel">
          <div className="section-head">
            <div>
              <span className="eyebrow">Thông tin học viên</span>
              <h2>Tất cả học viên và tiến độ</h2>
            </div>
            <span className="pill">{studentSummary.length} học viên</span>
          </div>

          <AdminDataTable
            columns={['Học sinh', 'Email', 'Khóa paid', 'Bài hoàn thành', 'Đơn hàng']}
            rows={studentSummary}
            emptyText="Chưa có học viên."
            renderRow={(student) => (
              <tr key={student.id}>
                <td>{student.fullName}</td>
                <td>{getDisplayLogin(student.email) || 'Chưa có email'}</td>
                <td>{student.paidCourses}</td>
                <td>{student.completedLessons}</td>
                <td>{student.ordersCount}</td>
              </tr>
            )}
          />
        </div>
      </section>
      ) : null}

      {adminSection === 'he-thong' ? (
      <section className="content-card content-card--enterprise admin-panel">
        <div className="section-head">
          <div>
            <span className="eyebrow">Quyền hệ thống</span>
            <h2>Phân quyền theo vai trò</h2>
          </div>
          <button type="button" className="button" onClick={handleSavePermissions} disabled={saving}>
            Lưu quyền
          </button>
        </div>

        <div className="admin-permission-grid">
          {permissionDraft.map((rolePermission) => (
            <article key={rolePermission.role} className="admin-permission-card">
              <div>
                <span className="eyebrow">Vai trò</span>
                <h3>{rolePermission.label}</h3>
              </div>

              <div className="admin-permission-list">
                {Object.entries(permissionLabels).map(([permissionKey, label]) => (
                  <label key={`${rolePermission.role}-${permissionKey}`} className="admin-checkbox">
                    <input
                      type="checkbox"
                      checked={Boolean(rolePermission.permissions[permissionKey])}
                      onChange={(event) => updatePermission(rolePermission.role, permissionKey, event.target.checked)}
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </article>
          ))}
        </div>
      </section>
      ) : null}

          </div>
        </div>
      </section>
    </DashboardShell>
  );
}
