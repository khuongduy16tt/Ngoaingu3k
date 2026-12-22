// Tài khoản do admin tạo sẵn cho khách: đăng nhập bằng tên đăng nhập dạng
// StudentNN3k@1234 thay vì email. Supabase Auth bắt buộc có email hợp lệ nên
// tên đăng nhập được đổi thành một email nội bộ (studentnn3k-1234@...) — client
// cũng đổi y như vậy khi học viên gõ vào ô đăng nhập (client/src/lib/accountLogin.js).

export const MANAGED_ACCOUNT_EMAIL_DOMAIN = 'taikhoan.ngoaingu3k.vn';
export const MANAGED_ACCOUNT_DEFAULT_PASSWORD = 'Ngoaingu3k@123';
export const MANAGED_USERNAME_PREFIX = 'StudentNN3k@';

const SUFFIX_PATTERN = /^[A-Za-z0-9]{4,10}$/;

export function generateUsername(random = Math.random) {
  let suffix = '';
  for (let index = 0; index < 4; index += 1) suffix += String(Math.floor(random() * 10));
  return `${MANAGED_USERNAME_PREFIX}${suffix}`;
}

// Nhận cả "StudentNN3k@1234" lẫn chỉ phần đuôi "1234"; trả '' nếu không hợp lệ.
export function getUsernameSuffix(value) {
  const trimmed = String(value || '').trim();
  const suffix = trimmed.toLowerCase().startsWith(MANAGED_USERNAME_PREFIX.toLowerCase())
    ? trimmed.slice(MANAGED_USERNAME_PREFIX.length)
    : trimmed;
  return SUFFIX_PATTERN.test(suffix) ? suffix.toUpperCase() : '';
}

export function isValidUsername(value) {
  return Boolean(getUsernameSuffix(value));
}

export function normalizeUsername(value) {
  const suffix = getUsernameSuffix(value);
  return suffix ? `${MANAGED_USERNAME_PREFIX}${suffix}` : '';
}

export function usernameToEmail(username) {
  return `studentnn3k-${getUsernameSuffix(username).toLowerCase()}@${MANAGED_ACCOUNT_EMAIL_DOMAIN}`;
}
