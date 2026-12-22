import { Router } from 'express';
import { supabaseAdmin, isSupabaseAdminReady } from '../config/supabase.js';
import { mockCourses, mockUsers } from '../data/mock.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  MANAGED_ACCOUNT_DEFAULT_PASSWORD,
  generateUsername,
  isValidUsername,
  normalizeUsername,
  usernameToEmail
} from '../lib/managedAccount.js';

const router = Router();

// All admin routes require authentication + admin role
router.use(requireAuth, requireRole('admin'));

/**
 * GET /api/admin/stats
 * Returns aggregate platform statistics.
 */
router.get('/stats', async (_req, res) => {
  if (!isSupabaseAdminReady()) {
    return res.json({
      students: mockUsers.filter((u) => u.role === 'student').length,
      teachers: mockUsers.filter((u) => u.role === 'teacher').length,
      admins: mockUsers.filter((u) => u.role === 'admin').length,
      courses: mockCourses.length,
      mode: 'mock',
    });
  }

  try {
    const [profilesRes, coursesRes, ordersRes] = await Promise.all([
      supabaseAdmin.from('profiles').select('role'),
      supabaseAdmin.from('courses').select('id', { count: 'exact', head: true }),
      supabaseAdmin.from('orders').select('status').eq('status', 'paid'),
    ]);

    const profiles = profilesRes.data || [];

    return res.json({
      students: profiles.filter((p) => p.role === 'student').length,
      teachers: profiles.filter((p) => p.role === 'teacher').length,
      admins: profiles.filter((p) => p.role === 'admin').length,
      courses: coursesRes.count || 0,
      paidOrders: (ordersRes.data || []).length,
      mode: 'supabase',
    });
  } catch (err) {
    console.error('[GET /api/admin/stats]', err.message);
    return res.status(500).json({ message: 'Lỗi máy chủ.' });
  }
});

/**
 * GET /api/admin/users
 * Returns all user profiles.
 */
router.get('/users', async (_req, res) => {
  if (!isSupabaseAdminReady()) {
    return res.json({ data: mockUsers, mode: 'mock' });
  }

  try {
    const { data, error } = await supabaseAdmin
      .from('profiles')
      .select('id, full_name, email, phone, role, avatar_url, created_at')
      .order('created_at', { ascending: false });

    if (error) return res.status(500).json({ message: 'Lỗi truy vấn.' });
    return res.json({ data: data || [], mode: 'supabase' });
  } catch (err) {
    console.error('[GET /api/admin/users]', err.message);
    return res.status(500).json({ message: 'Lỗi máy chủ.' });
  }
});

/**
 * PATCH /api/admin/users/:userId
 * Updates a user's role or profile info.
 */
router.patch('/users/:userId', async (req, res) => {
  const { userId } = req.params;
  const { role, full_name, phone } = req.body;

  if (!isSupabaseAdminReady()) {
    return res.json({ message: 'Cập nhật thành công (mock mode).', mode: 'mock' });
  }

  try {
    const updates = {};
    if (role) updates.role = role;
    if (full_name) updates.full_name = full_name;
    if (phone !== undefined) updates.phone = phone;
    updates.updated_at = new Date().toISOString();

    const { error } = await supabaseAdmin
      .from('profiles')
      .update(updates)
      .eq('id', userId);

    if (error) return res.status(400).json({ message: error.message });
    return res.json({ message: 'Cập nhật thành công.', mode: 'supabase' });
  } catch (err) {
    console.error('[PATCH /api/admin/users/:userId]', err.message);
    return res.status(500).json({ message: 'Lỗi máy chủ.' });
  }
});

function isAlreadyRegisteredError(error) {
  return /already (been )?registered|already exists|email_exists/i.test(
    `${error?.message || ''} ${error?.code || ''}`
  );
}

async function grantCoursesToUser(userId, courseIds) {
  if (!courseIds.length) {
    return { error: null };
  }

  const paidAt = new Date().toISOString();
  const rows = courseIds.map((courseId) => ({
    user_id: userId,
    course_id: courseId,
    provider: 'admin',
    status: 'paid',
    amount: 0,
    paid_at: paidAt
  }));

  const { error } = await supabaseAdmin.from('orders').insert(rows);
  if (!error) {
    return { error: null };
  }

  // Chưa chạy migration SePay thì bảng chưa có cột paid_at.
  if (/paid_at/i.test(error.message || '')) {
    const { error: retryError } = await supabaseAdmin
      .from('orders')
      .insert(rows.map(({ paid_at: _paidAt, ...row }) => row));
    return { error: retryError };
  }

  return { error };
}

/**
 * POST /api/admin/accounts
 * Admin tạo sẵn tài khoản cho khách: tên đăng nhập (tự sinh nếu bỏ trống), mật
 * khẩu gốc Ngoaingu3k@123 và mở sẵn các khóa đã chọn. Lần đầu đăng nhập học
 * viên bị bắt đổi mật khẩu (cờ must_change_password trong user_metadata).
 */
router.post('/accounts', async (req, res) => {
  const rawUsername = String(req.body?.username || '').trim();
  const requestedUsername = normalizeUsername(rawUsername);
  const fullName = String(req.body?.fullName || '').trim();
  const phone = String(req.body?.phone || '').replace(/[^\d+]/g, '');
  const courseIds = Array.isArray(req.body?.courseIds)
    ? [...new Set(req.body.courseIds.map((id) => String(id || '').trim()).filter(Boolean))]
    : [];

  if (rawUsername && !isValidUsername(rawUsername)) {
    return res.status(400).json({ message: 'Tên đăng nhập phải có dạng StudentNN3k@xxxx (phần sau @ gồm 4–10 chữ hoặc số).' });
  }

  if (!isSupabaseAdminReady()) {
    return res.json({
      username: requestedUsername || generateUsername(),
      password: MANAGED_ACCOUNT_DEFAULT_PASSWORD,
      courseCount: courseIds.length,
      mode: 'mock'
    });
  }

  try {
    let createdUser = null;
    let username = requestedUsername;

    // Tên tự sinh có thể trùng tài khoản cũ: bốc lại vài lần.
    for (let attempt = 0; attempt < (requestedUsername ? 1 : 5) && !createdUser; attempt += 1) {
      if (!requestedUsername) {
        username = generateUsername();
      }

      const { data, error } = await supabaseAdmin.auth.admin.createUser({
        email: usernameToEmail(username),
        password: MANAGED_ACCOUNT_DEFAULT_PASSWORD,
        email_confirm: true,
        user_metadata: {
          full_name: fullName || username,
          phone,
          username,
          role: 'student',
          must_change_password: true
        }
      });

      if (!error && data?.user) {
        createdUser = data.user;
        break;
      }

      if (isAlreadyRegisteredError(error)) {
        if (requestedUsername) {
          return res.status(409).json({ message: `Tên đăng nhập ${username} đã có người dùng. Hãy chọn tên khác.` });
        }
        continue;
      }

      console.error('[POST /api/admin/accounts] createUser', error?.message);
      return res.status(500).json({ message: 'Chưa tạo được tài khoản. Vui lòng thử lại.' });
    }

    if (!createdUser) {
      return res.status(500).json({ message: 'Chưa tạo được tên đăng nhập riêng. Vui lòng thử lại.' });
    }

    // Trigger handle_new_user đã tạo hồ sơ; ghi đè lại cho chắc họ tên/SĐT.
    await supabaseAdmin.from('profiles').upsert({
      id: createdUser.id,
      full_name: fullName || username,
      email: createdUser.email,
      phone: phone || null,
      role: 'student'
    });

    const { error: grantError } = await grantCoursesToUser(createdUser.id, courseIds);
    if (grantError) {
      console.error('[POST /api/admin/accounts] grant', grantError.message);
      // Không để lại tài khoản thiếu khóa học — xóa đi để admin tạo lại.
      await supabaseAdmin.auth.admin.deleteUser(createdUser.id);
      return res.status(500).json({ message: 'Chưa mở được khóa học cho tài khoản. Vui lòng thử lại.' });
    }

    return res.status(201).json({
      userId: createdUser.id,
      username,
      password: MANAGED_ACCOUNT_DEFAULT_PASSWORD,
      courseCount: courseIds.length,
      mode: 'supabase'
    });
  } catch (err) {
    console.error('[POST /api/admin/accounts]', err.message);
    return res.status(500).json({ message: 'Lỗi máy chủ.' });
  }
});

export default router;
