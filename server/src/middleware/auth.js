import { supabaseAdmin, isSupabaseAdminReady } from '../config/supabase.js';

// Đổi vai trò / khóa tài khoản sẽ có hiệu lực chậm tối đa chừng này.
const AUTH_CACHE_TTL_MS = 60 * 1000;
const AUTH_CACHE_MAX = 500;
const authCache = new Map();

function rememberAuth(token, user) {
  if (authCache.size >= AUTH_CACHE_MAX) {
    // Map giữ thứ tự chèn: bỏ mục cũ nhất.
    authCache.delete(authCache.keys().next().value);
  }
  authCache.set(token, { user, expiresAt: Date.now() + AUTH_CACHE_TTL_MS });
}

/**
 * Auth middleware — verifies the Supabase JWT from the Authorization header.
 * Attaches `req.user` with { id, email, role } on success.
 *
 * If Supabase is not configured, falls back to allowing the request
 * with a mock user (dev mode only).
 */
export async function requireAuth(req, res, next) {
  const header = req.headers.authorization;

  if (!header || !header.startsWith('Bearer ')) {
    if (!isSupabaseAdminReady()) {
      // Dev fallback: attach mock user
      req.user = { id: 'dev-user', email: 'dev@ngoaingu3k.com', role: 'admin' };
      return next();
    }
    return res.status(401).json({ message: 'Thiếu token xác thực.' });
  }

  if (!isSupabaseAdminReady()) {
    req.user = { id: 'dev-user', email: 'dev@ngoaingu3k.com', role: 'admin' };
    return next();
  }

  const token = header.slice(7);

  // Xác thực tốn 2 lượt gọi Supabase (~600ms). Màn thanh toán gọi API vài giây
  // một lần nên nhớ kết quả trong thời gian ngắn cho cùng một token.
  const cached = authCache.get(token);
  if (cached && cached.expiresAt > Date.now()) {
    req.user = cached.user;
    return next();
  }

  try {
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    if (error || !data.user) {
      return res.status(401).json({ message: 'Token không hợp lệ hoặc đã hết hạn.' });
    }

    // Fetch profile role
    const { data: profile } = await supabaseAdmin
      .from('profiles')
      .select('role')
      .eq('id', data.user.id)
      .maybeSingle();

    req.user = {
      id: data.user.id,
      email: data.user.email,
      role: profile?.role || 'student',
    };

    rememberAuth(token, req.user);
    return next();
  } catch (err) {
    console.error('[Auth middleware]', err.message);
    return res.status(500).json({ message: 'Lỗi xác thực.' });
  }
}

/**
 * Đọc người dùng từ token nếu có, KHÔNG chặn request khi thiếu/sai token —
 * cho các API công khai nhưng trả nhiều hơn cho người có quyền (vd nội dung
 * bài học). Trả null khi là khách hoặc token không hợp lệ.
 */
export async function readOptionalUser(req) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ') || !isSupabaseAdminReady()) {
    return null;
  }

  const token = header.slice(7);
  const cached = authCache.get(token);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.user;
  }

  try {
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    if (error || !data.user) {
      return null;
    }

    const { data: profile } = await supabaseAdmin
      .from('profiles')
      .select('role')
      .eq('id', data.user.id)
      .maybeSingle();

    const user = {
      id: data.user.id,
      email: data.user.email,
      role: profile?.role || 'student',
    };
    rememberAuth(token, user);
    return user;
  } catch (err) {
    console.error('[readOptionalUser]', err.message);
    return null;
  }
}

/**
 * Role check middleware — requires the user to have a specific role.
 * Must be used AFTER requireAuth.
 */
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ message: 'Chưa xác thực.' });
    }

    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ message: 'Không đủ quyền truy cập.' });
    }

    return next();
  };
}
