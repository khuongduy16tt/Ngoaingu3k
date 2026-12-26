import { describe, expect, it } from 'vitest';
import { findMp4Duration, getDriveFileId } from './driveVideo.js';
import {
  computeStreak,
  getCourseCompletion,
  getExerciseCups,
  getGradableTabs,
  getRequiredStreak,
  getRequiredWatchSeconds,
  getWatchCredit,
  gradeTab,
  vnDay
} from './studyRewards.js';

const NOW = new Date('2026-12-26T05:00:00Z');
const twoCups = (...days) => days.flatMap((day) => [day, day]);

describe('chuỗi ngày học', () => {
  it('ngày đổi theo giờ Việt Nam', () => {
    expect(vnDay('2026-12-25T16:59:00Z')).toBe('2026-12-25');
    expect(vnDay('2026-12-25T17:00:00Z')).toBe('2026-12-26');
  });

  it('cần 2 cúp mỗi ngày; hôm nay chưa học thì chuỗi chưa mất', () => {
    const streak = computeStreak([...twoCups('2026-12-24', '2026-12-25'), '2026-12-26'], [], NOW);
    expect(streak).toMatchObject({ current: 2, best: 2, todayCups: 1, missedDays: 0 });
  });

  it('nghỉ 1 ngày là mất chuỗi, khôi phục thì nối lại mà không cộng ngày nghỉ', () => {
    const days = twoCups('2026-12-22', '2026-12-23', '2026-12-24');
    expect(computeStreak(days, [], NOW)).toMatchObject({ current: 0, best: 3, recoverableDays: ['2026-12-25'] });
    const recovered = [{ missed_on: '2026-12-25', created_at: NOW.toISOString() }];
    expect(computeStreak(days, recovered, NOW)).toMatchObject({ current: 3, recoveriesLeft: 2, recoverableDays: [] });
  });

  it('đã học lại sau ngày nghỉ vẫn khôi phục được', () => {
    const days = twoCups('2026-12-23', '2026-12-24', '2026-12-26');
    expect(computeStreak(days, [], NOW)).toMatchObject({ current: 1, recoverableDays: ['2026-12-25'] });
    const recovered = [{ missed_on: '2026-12-25', created_at: NOW.toISOString() }];
    expect(computeStreak(days, recovered, NOW).current).toBe(3);
  });

  it('nghỉ quá số lượt còn lại trong tháng thì không khôi phục được; sang tháng có lại 3 lượt', () => {
    const days = twoCups('2026-12-21');
    expect(computeStreak(days, [], NOW)).toMatchObject({ missedDays: 4, recoverableDays: [] });
    const lastMonth = [{ missed_on: '2026-11-02', created_at: '2026-11-03T00:00:00Z' }];
    expect(computeStreak(days, lastMonth, NOW).recoveriesLeft).toBe(3);
  });

  it('chưa có cúp nào', () => {
    expect(computeStreak([], [], NOW)).toMatchObject({ current: 0, best: 0, missedDays: 0 });
  });
});

describe('cúp', () => {
  const content = JSON.stringify({
    tabs: [
      { id: 'v', kind: 'video' },
      {
        id: 'a',
        exercises: Array.from({ length: 9 }, (_, i) => ({ id: `q${i}`, options: ['x', 'y'], correctAnswer: 'B' }))
      },
      {
        id: 'b',
        exercises: [
          { id: 'f', type: 'fill_blank', acceptedAnswers: ['Hello.'] },
          { id: 'w', type: 'writing', prompt: 'Viết' }
        ]
      }
    ]
  });
  const tabs = getGradableTabs(content);

  it('đọc nội dung lưu dạng chuỗi và bỏ câu không chấm được', () => {
    expect(tabs.map((tab) => [tab.id, tab.max])).toEqual([['a', 9], ['b', 1]]);
  });

  it('chấm lại bài làm', () => {
    expect(gradeTab(tabs[0], { q0: 'B', q1: 'a', q2: 'b' })).toBe(2);
    expect(gradeTab(tabs[1], { f: ' hello ' })).toBe(1);
    expect(gradeTab(tabs[1], null)).toBe(0);
  });

  it('mới làm một phần bài thì chưa được cúp; 90% được 1, 100% được 2', () => {
    expect(getExerciseCups(tabs, { b: 1 })).toEqual([]);
    expect(getExerciseCups(tabs, { a: 9 })).toEqual(['exercise']);
    expect(getExerciseCups(tabs, { a: 9, b: 1 })).toEqual(['exercise', 'perfect']);
    expect(getExerciseCups([], {})).toEqual([]);
  });

  it('chỉ cộng thời gian xem thật, nghỉ lâu không cộng bù', () => {
    expect(getWatchCredit(null, NOW)).toBe(0);
    expect(getWatchCredit(new Date(NOW - 20000), NOW)).toBe(20);
    expect(getWatchCredit(new Date(NOW - 600000), NOW)).toBe(0);
    expect(getRequiredWatchSeconds(1000)).toBe(900);
  });
});

describe('hoàn thành khóa', () => {
  it('chuỗi cần đạt = số bài, không quá số ngày của gói', () => {
    expect(getRequiredStreak(80, null)).toBe(80);
    expect(getRequiredStreak(80, 2)).toBe(60);
  });

  it('cần đủ cúp video và cúp bài tập của mọi bài', () => {
    const lessons = [{ id: '1', hasVideo: true, hasExercise: true }, { id: '2', hasVideo: false, hasExercise: true }];
    const earned = new Map([['1', new Set(['video', 'exercise'])]]);
    expect(getCourseCompletion(lessons, earned)).toEqual({ done: 2, total: 3, complete: false });
    earned.set('2', new Set(['exercise']));
    expect(getCourseCompletion(lessons, earned).complete).toBe(true);
  });
});

describe('thời lượng video', () => {
  const box = (type, body) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length + 8);
    head.write(type, 4, 'latin1');
    return Buffer.concat([head, body]);
  };

  it('tìm được moov nằm sau phần dữ liệu lớn', async () => {
    const mvhd = Buffer.alloc(100);
    mvhd.writeUInt32BE(1000, 12);
    mvhd.writeUInt32BE(754000, 16);
    const file = Buffer.concat([box('ftyp', Buffer.alloc(16)), box('mdat', Buffer.alloc(200000)), box('moov', box('mvhd', mvhd))]);
    expect(await findMp4Duration(async (start, length) => file.subarray(start, start + length))).toBe(754);
  });

  it('không phải mp4 thì trả 0', async () => {
    expect(await findMp4Duration(async () => Buffer.from('<!DOCTYPE html><html></html>'))).toBe(0);
    expect(await findMp4Duration(async () => Buffer.alloc(0))).toBe(0);
  });

  it('lấy mã file từ các dạng link', () => {
    const id = '18OmaG4HlL5_q6aBB880cVMt7oOLJKke0';
    expect(getDriveFileId(`https://drive.google.com/file/d/${id}/view`)).toBe(id);
    expect(getDriveFileId(`https://drive.google.com/open?id=${id}`)).toBe(id);
    expect(getDriveFileId('')).toBe('');
  });
});
