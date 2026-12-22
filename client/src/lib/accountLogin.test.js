import { describe, expect, it } from 'vitest';
import { getDisplayLogin, isManagedUsername, mustChangePassword, toLoginEmail } from './accountLogin';

describe('accountLogin', () => {
  it('giữ nguyên email, đổi StudentNN3k@xxxx thành email nội bộ', () => {
    expect(toLoginEmail(' ban@gmail.com ')).toBe('ban@gmail.com');
    expect(toLoginEmail('StudentNN3k@1234')).toBe('studentnn3k-1234@taikhoan.ngoaingu3k.vn');
    expect(toLoginEmail('studentnn3k@ab12')).toBe('studentnn3k-ab12@taikhoan.ngoaingu3k.vn');
  });

  it('hiện tên đăng nhập thay cho email nội bộ', () => {
    expect(getDisplayLogin('studentnn3k-1234@taikhoan.ngoaingu3k.vn')).toBe('StudentNN3k@1234');
    expect(getDisplayLogin('ban@gmail.com')).toBe('ban@gmail.com');
  });

  it('nhận biết tên đăng nhập và cờ đổi mật khẩu', () => {
    expect(isManagedUsername('StudentNN3k@1234')).toBe(true);
    expect(isManagedUsername('ban@gmail.com')).toBe(false);
    expect(mustChangePassword({ user_metadata: { must_change_password: true } })).toBe(true);
    expect(mustChangePassword(null)).toBe(false);
  });
});
