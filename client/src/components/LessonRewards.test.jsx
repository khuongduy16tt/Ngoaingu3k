import React, { useRef } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as service from '../lib/rewardsService';
import { CourseLessonList } from './CourseLessonList';
import { LessonRewards, WatchProgress } from './LessonRewards';

const rewards = {
  courseId: 'c1',
  cupsPerDay: 2,
  lessons: { l1: { max: 3, hasVideo: true, hasExercise: true, cups: ['video'] } },
  streak: { current: 0, best: 4, todayCups: 1, recoveriesLeft: 3, recoverableDays: 1 },
  requiredStreak: 25,
  completion: { done: 1, total: 49 },
  certificate: null
};

function Player(props) {
  const ref = useRef(null);
  return (
    <>
      <iframe ref={ref} title="video" tabIndex={0} />
      <WatchProgress iframeRef={ref} lessonId="l1" token="t" {...props} />
    </>
  );
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('LessonRewards', () => {
  it('hiện cúp của bài và khôi phục được chuỗi', async () => {
    const next = { ...rewards, streak: { ...rewards.streak, current: 4 } };
    const recover = vi.spyOn(service, 'recoverStreak').mockResolvedValue(next);
    const onChange = vi.fn();
    render(<MemoryRouter><LessonRewards rewards={rewards} lessonId="l1" token="t" onChange={onChange} /></MemoryRouter>);
    expect(screen.getAllByText('Đã đạt')).toHaveLength(1);
    expect(screen.getAllByText('Chưa đạt')).toHaveLength(2);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Khôi phục chuỗi/ })));
    expect(recover).toHaveBeenCalledWith('c1', 't');
    expect(onChange).toHaveBeenCalledWith(next);
  });

  it('danh sách bài hiện cúp thay cho sao khi có dữ liệu cúp', () => {
    render(<CourseLessonList sections={[{ title: 'C1', lessons: [{ id: 'l1', title: 'Bài 1' }] }]} cupMap={rewards.lessons} />);
    expect(screen.getByText('1/3 cúp')).toBeTruthy();
    expect(screen.queryByLabelText(/sao/)).toBeNull();
  });
});

describe('WatchProgress', () => {
  it('chỉ tính giờ sau khi bấm vào video và báo khi đủ cúp', async () => {
    vi.useFakeTimers();
    vi.spyOn(service, 'getWatchProgress').mockResolvedValue({ watchedSeconds: 0, requiredSeconds: 60 });
    const report = vi.spyOn(service, 'reportWatching').mockResolvedValue({ watchedSeconds: 0, requiredSeconds: 60 });
    const onEarned = vi.fn();
    render(<Player onEarned={onEarned} />);
    await act(async () => vi.advanceTimersByTimeAsync(30000));
    expect(report).not.toHaveBeenCalled();

    screen.getByTitle('video').focus();
    await act(async () => vi.advanceTimersByTimeAsync(500));
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(report).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/0:05 \/ 1:00/)).toBeTruthy();

    report.mockResolvedValue({ earned: true, watchedSeconds: 60, requiredSeconds: 60, summary: rewards });
    await act(async () => vi.advanceTimersByTimeAsync(20000));
    expect(onEarned).toHaveBeenCalledWith(rewards);
    expect(screen.getByText(/đã nhận cúp video/)).toBeTruthy();
  });
});
