import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { getWatchProgress, recoverStreak, reportWatching } from '../lib/rewardsService';
import { toFriendlyError } from '../lib/friendlyError';
import { TrophyIcon } from './CourseLessonList';

const REPORT_EVERY_SECONDS = 20;
const TICK_MS = 500;

const CUP_LABELS = {
  video: 'Xem 90% video',
  exercise: 'Đúng 90% bài tập',
  perfect: 'Đúng 100% bài tập'
};

/** Ba cúp của bài đang học, chuỗi ngày và nút khôi phục chuỗi. */
export function LessonRewards({ rewards, lessonId, token, onChange, submitError = '', onRetrySubmit }) {
  const [recovering, setRecovering] = useState(false);
  const [error, setError] = useState('');

  if (!rewards) return null;

  const { streak, requiredStreak, completion, certificate, cupsPerDay, courseId } = rewards;
  const lesson = rewards.lessons[lessonId];
  const kinds = lesson
    ? [...(lesson.hasVideo ? ['video'] : []), ...(lesson.hasExercise ? ['exercise', 'perfect'] : [])]
    : [];

  async function handleRecover() {
    setRecovering(true);
    setError('');
    try {
      const next = await recoverStreak(courseId, token);
      if (next) onChange?.(next);
    } catch (recoverError) {
      setError(toFriendlyError(recoverError, 'Chưa khôi phục được chuỗi. Vui lòng thử lại.'));
    } finally {
      setRecovering(false);
    }
  }

  return (
    <section className="rewards" aria-label="Cúp và chuỗi ngày học">
      {kinds.length ? (
        <ul className="rewards__cups">
          {kinds.map((kind) => {
            const earned = lesson.cups.includes(kind);
            return (
              <li key={kind} className={earned ? 'is-earned' : ''}>
                <TrophyIcon className="rewards__cup-icon" />
                <span>
                  {CUP_LABELS[kind]}
                  <small>{earned ? 'Đã đạt' : 'Chưa đạt'}</small>
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}

      <div className="rewards__streak">
        <p>
          <strong>Chuỗi {streak.current} ngày</strong>
          <span>
            Hôm nay {Math.min(streak.todayCups, cupsPerDay)}/{cupsPerDay} cúp
          </span>
          <span>Còn {streak.recoveriesLeft} lượt khôi phục tháng này</span>
        </p>
        {certificate ? (
          <Link className="button" to={`/certificate/${courseId}`}>
            Xem chứng chỉ
          </Link>
        ) : (
          <p className="rewards__goal">
            Hoàn học phí: chuỗi dài nhất {Math.min(streak.best, requiredStreak)}/{requiredStreak} ngày, đã đạt{' '}
            {completion.done}/{completion.total} cúp bắt buộc (90% video và 90% bài tập mỗi bài)
          </p>
        )}
        {!certificate && streak.recoverableDays > 0 ? (
          <button type="button" className="button-ghost" onClick={handleRecover} disabled={recovering}>
            {recovering ? 'Đang khôi phục...' : `Khôi phục chuỗi (dùng ${streak.recoverableDays} lượt)`}
          </button>
        ) : null}
      </div>

      {error ? <p className="rewards__error" role="alert">{error}</p> : null}
      {submitError ? (
        <p className="rewards__error" role="alert">
          {submitError}{' '}
          <button type="button" className="button-ghost" onClick={onRetrySubmit}>
            Gửi lại
          </button>
        </p>
      ) : null}
    </section>
  );
}

function formatMinutes(seconds) {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

/**
 * Đếm thời gian xem video. Khung phát Google Drive không cho trang biết video
 * đang chạy hay dừng, nên coi là đang xem khi học viên đã bấm vào khung phát và
 * đang ở trang này; sang tab hay cửa sổ khác thì ngừng đếm.
 */
export function WatchProgress({ iframeRef, lessonId, token, hasCup, onEarned }) {
  const [progress, setProgress] = useState(null);
  const [extraSeconds, setExtraSeconds] = useState(0);
  const [started, setStarted] = useState(false);
  const [paused, setPaused] = useState(false);
  const [earned, setEarned] = useState(false);
  const [offline, setOffline] = useState(false);
  const onEarnedRef = useRef(onEarned);
  onEarnedRef.current = onEarned;
  const progressRef = useRef(progress);
  progressRef.current = progress;
  const tokenRef = useRef(token);
  tokenRef.current = token;

  const enabled = Boolean(progress);

  useEffect(() => {
    let active = true;
    setProgress(null);
    setExtraSeconds(0);
    setStarted(false);
    setPaused(false);
    setEarned(false);
    setOffline(false);
    getWatchProgress(lessonId, tokenRef.current)
      .then((result) => active && setProgress(result))
      .catch((error) => console.warn('[getWatchProgress]', error?.message || error));
    return () => {
      active = false;
    };
  }, [lessonId]);

  useEffect(() => {
    if (!enabled || started) return undefined;
    const timer = window.setInterval(() => {
      if (iframeRef.current && document.activeElement === iframeRef.current) setStarted(true);
    }, TICK_MS);
    return () => window.clearInterval(timer);
  }, [enabled, started, iframeRef]);

  useEffect(() => {
    if (!enabled || !started || earned) return undefined;
    let active = true;
    // Giờ xem (ms) chưa được máy chủ ghi nhận.
    let pendingMs = 0;
    let watching = false;
    let lastTick = Date.now();
    let lastReport = 0;
    // Gửi lần lượt: báo "tạm dừng" phải tới trước báo "xem tiếp".
    let queue = Promise.resolve();

    function report(resumed = false) {
      const sentMs = pendingMs;
      lastReport = Date.now();
      queue = queue.then(async () => {
        if (!active) return;
        try {
          const result = await reportWatching(lessonId, tokenRef.current, { resumed });
          if (!active || !result) return;
          setOffline(false);
          setProgress(result);
          // Phần xem thêm trong lúc chờ trả lời vẫn được giữ lại.
          pendingMs = Math.max(0, pendingMs - sentMs);
          setExtraSeconds(pendingMs / 1000);
          if (result.earned) {
            setEarned(true);
            onEarnedRef.current?.(result.summary);
          }
        } catch (error) {
          console.warn('[reportWatching]', error?.message || error);
          if (active) setOffline(true);
        }
      });
    }

    function tick() {
      const now = Date.now();
      const isHere = document.visibilityState === 'visible' && document.hasFocus();
      if (watching) {
        pendingMs += now - lastTick;
        setExtraSeconds(pendingMs / 1000);
      }
      lastTick = now;

      if (isHere !== watching) {
        watching = isHere;
        setPaused(!isHere);
        report(isHere);
        return;
      }
      if (!watching) return;

      const { watchedSeconds, requiredSeconds } = progressRef.current;
      const isEnough = watchedSeconds + pendingMs / 1000 >= requiredSeconds;
      if (now - lastReport >= (isEnough ? 5 : REPORT_EVERY_SECONDS) * 1000) report();
    }

    tick();
    const timer = window.setInterval(tick, TICK_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [enabled, started, earned, lessonId]);

  if (!progress) return null;

  const { requiredSeconds } = progress;
  // Hiện theo độ dài thật của video cho khớp đồng hồ trên khung phát; không đọc
  // được độ dài thì hiện theo số phút cần xem.
  const totalSeconds = Math.max(progress.durationSeconds || 0, requiredSeconds);
  const watched = Math.min(progress.watchedSeconds + (earned ? 0 : extraSeconds), totalSeconds);
  const goal = `Xem đủ ${formatMinutes(requiredSeconds)} để nhận cúp.`;
  const hint = earned
    ? 'Bạn đã nhận cúp video cho hôm nay.'
    : offline
      ? 'Mất kết nối, thời gian xem đang tạm dừng.'
      : started && paused
        ? 'Đã tạm dừng tính giờ vì bạn rời trang. Bấm vào trang này để tính tiếp.'
        : hasCup
          ? 'Bạn đã có cúp video của bài này. Xem lại để tính cúp cho hôm nay.'
          : started
            ? `Đang tính giờ xem. ${goal} Tua video không làm tăng thời gian.`
            : `Bấm phát video để bắt đầu tính giờ. ${goal} Tua video không làm tăng thời gian.`;

  return (
    <div className="watch-progress">
      <div className="watch-progress__head">
        <span role="status">{hint}</span>
        <strong>
          Đã xem {formatMinutes(watched)} / {formatMinutes(totalSeconds)}
        </strong>
      </div>
      <div
        className="watch-progress__bar"
        role="progressbar"
        aria-label="Thời gian đã xem video"
        aria-valuemin={0}
        aria-valuemax={totalSeconds}
        aria-valuenow={Math.floor(watched)}
      >
        <span style={{ transform: `scaleX(${totalSeconds ? watched / totalSeconds : 0})` }} />
      </div>
    </div>
  );
}
