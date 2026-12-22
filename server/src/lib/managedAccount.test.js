import { describe, expect, it } from 'vitest';
import { generateUsername, isValidUsername, normalizeUsername, usernameToEmail } from './managedAccount.js';

describe('managedAccount', () => {
  it('sinh tên đăng nhập dạng StudentNN3k@xxxx', () => {
    for (let index = 0; index < 50; index += 1) {
      expect(generateUsername()).toMatch(/^StudentNN3k@\d{4}$/);
    }
  });

  it('kiểm tra tên đăng nhập hợp lệ', () => {
    expect(isValidUsername('StudentNN3k@1234')).toBe(true);
    expect(isValidUsername('1234')).toBe(true);
    expect(isValidUsername('StudentNN3k@12')).toBe(false);
    expect(isValidUsername('StudentNN3k@12 34')).toBe(false);
  });

  it('chuẩn hóa và đổi thành email nội bộ, không phân biệt hoa thường', () => {
    expect(normalizeUsername(' studentnn3k@ab12 ')).toBe('StudentNN3k@AB12');
    expect(normalizeUsername('bad name')).toBe('');
    expect(usernameToEmail('StudentNN3k@1234')).toBe('studentnn3k-1234@taikhoan.ngoaingu3k.vn');
    expect(usernameToEmail('STUDENTNN3K@1234')).toBe('studentnn3k-1234@taikhoan.ngoaingu3k.vn');
  });
});
