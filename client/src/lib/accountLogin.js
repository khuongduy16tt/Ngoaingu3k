// Tài khoản admin tạo sẵn đăng nhập bằng tên đăng nhập dạng StudentNN3k@1234.
// Supabase cần email hợp lệ nên tên đăng nhập được đổi thành email nội bộ —
// phải khớp với server/src/lib/managedAccount.js.

export const MANAGED_ACCOUNT_EMAIL_DOMAIN = 'taikhoan.ngoaingu3k.vn';
export const MANAGED_ACCOUNT_DEFAULT_PASSWORD = 'Ngoaingu3k@123';
export const MANAGED_USERNAME_PREFIX = 'StudentNN3k@';

const SUFFIX_PATTERN = /^[A-Za-z0-9]{4,10}$/;
const MANAGED_EMAIL_PATTERN = new RegExp(`^studentnn3k-([a-z0-9]+)@${MANAGED_ACCOUNT_EMAIL_DOMAIN.replace(/\./g, '\\.')}$`, 'i');

// Gợi ý sẵn phần đuôi trong form admin (vd 1234); máy chủ vẫn kiểm tra trùng.
export function generateUsernameSuffix(random = Math.random) {
  let suffix = '';
  for (let index = 0; index < 4; index += 1) suffix += String(Math.floor(random() * 10));
  return suffix;
}

export function isValidUsernameSuffix(value) {
  return SUFFIX_PATTERN.test(String(value || '').trim());
}

// "StudentNN3k@1234" → "1234"; không đúng dạng thì ''.
export function getManagedUsernameSuffix(value) {
  const trimmed = String(value || '').trim();
  if (!trimmed.toLowerCase().startsWith(MANAGED_USERNAME_PREFIX.toLowerCase())) return '';
  const suffix = trimmed.slice(MANAGED_USERNAME_PREFIX.length);
  return SUFFIX_PATTERN.test(suffix) ? suffix : '';
}

export function isManagedUsername(value) {
  return Boolean(getManagedUsernameSuffix(value));
}

// Ô đăng nhập nhận cả email lẫn tên đăng nhập StudentNN3k@xxxx.
export function toLoginEmail(value) {
  const trimmed = String(value || '').trim();
  const suffix = getManagedUsernameSuffix(trimmed);
  return suffix ? `studentnn3k-${suffix.toLowerCase()}@${MANAGED_ACCOUNT_EMAIL_DOMAIN}` : trimmed;
}

export function isManagedAccountEmail(email) {
  return MANAGED_EMAIL_PATTERN.test(String(email || ''));
}

// Hiện tên đăng nhập thay cho email nội bộ (vd trong bảng người dùng).
export function getDisplayLogin(email) {
  const match = String(email || '').match(MANAGED_EMAIL_PATTERN);
  return match ? `${MANAGED_USERNAME_PREFIX}${match[1].toUpperCase()}` : String(email || '');
}

export function mustChangePassword(user) {
  return Boolean(user?.user_metadata?.must_change_password);
}
