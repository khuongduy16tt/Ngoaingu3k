import { describe, expect, it } from 'vitest';
import { courseDescription } from './courseDescriptions';

describe('mô tả khóa học', () => {
  it('chưa có mô tả hoặc chỉ có câu mặc định thì dùng mô tả viết sẵn', () => {
    expect(courseDescription('hsk-3', '')).toMatch(/^Khóa HSK 3/);
    expect(courseDescription('hsk-2', 'Khóa học được giảng viên tạo.')).toMatch(/^Khóa HSK 2/);
  });

  it('mô tả nhập ở trang quản trị được ưu tiên', () => {
    expect(courseDescription('hsk-4', 'Mô tả riêng')).toBe('Mô tả riêng');
    expect(courseDescription('khoa-moi', '')).toBe('');
  });
});
