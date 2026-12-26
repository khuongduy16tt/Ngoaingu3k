// Cúp, chuỗi ngày học và chứng chỉ. Mọi phép tính nằm ở server/src/routes/rewards.js;
// ở đây chỉ gọi và trả về null khi phần này chưa bật hoặc không áp dụng.
import { apiFetch } from './api';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function call(path, options) {
  const payload = await apiFetch(path, { timeoutMs: 30000, ...options });
  return payload?.enabled ? payload : null;
}

export async function getCourseRewards(courseId, token) {
  if (!token || !UUID_PATTERN.test(String(courseId || ''))) return null;
  try {
    return await call(`/api/rewards/courses/${courseId}`, { token });
  } catch (error) {
    // Không tải được thì phòng học vẫn dùng bình thường, chỉ là chưa hiện cúp.
    console.warn('[getCourseRewards]', error?.message || error);
    return null;
  }
}

export function getWatchProgress(lessonId, token) {
  return call(`/api/rewards/watch/${lessonId}`, { token });
}

export function reportWatching(lessonId, token, { resumed = false } = {}) {
  return call('/api/rewards/watch', { method: 'POST', token, body: { lessonId, resumed } });
}

export function submitExerciseForCups({ lessonId, tabId, answers }, token) {
  return call('/api/rewards/exercise', { method: 'POST', token, body: { lessonId, tabId, answers } });
}

export function recoverStreak(courseId, token) {
  return call('/api/rewards/recover', { method: 'POST', token, body: { courseId } });
}

export async function getCertificates(token) {
  return (await call('/api/rewards/certificates', { token }))?.data || null;
}

export function updateRefundStatus(id, refundStatus, token) {
  return call(`/api/rewards/certificates/${id}`, { method: 'PATCH', token, body: { refundStatus } });
}

/** Tổng cúp của một nhóm bài: { earned, max }. */
export function sumCups(lessons = [], cupMap = {}) {
  return lessons.reduce(
    (total, lesson) => {
      const entry = cupMap[lesson?.databaseId] || cupMap[lesson?.id];
      return entry ? { earned: total.earned + entry.cups.length, max: total.max + entry.max } : total;
    },
    { earned: 0, max: 0 }
  );
}
