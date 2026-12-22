import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const updateUser = vi.fn();
const authState = {
  isMockMode: false,
  session: {
    user: {
      id: 'u1',
      email: 'studentnn3k-1234@taikhoan.ngoaingu3k.vn',
      user_metadata: { must_change_password: true, username: 'StudentNN3k@1234' }
    }
  },
  supabase: { auth: { updateUser } },
  signOut: vi.fn()
};

vi.mock('../../providers/AuthProvider', () => ({ useAuth: () => authState }));
vi.mock('../../providers/AuthModalProvider', () => ({ useAuthModal: () => ({ isOpen: false }) }));
vi.mock('../BrandLogo', () => ({ BrandLogo: () => null }));

import { ForcePasswordChange } from './ForcePasswordChange';

beforeEach(() => {
  updateUser.mockReset();
  document.documentElement.style.overflow = '';
});

describe('ForcePasswordChange', () => {
  it('hiện tên đăng nhập và không cho dùng lại mật khẩu được cấp', () => {
    render(<ForcePasswordChange />);
    expect(screen.getByRole('dialog')).toHaveTextContent('StudentNN3k@1234');

    fireEvent.change(screen.getByLabelText('Mật khẩu mới'), { target: { value: 'Ngoaingu3k@123' } });
    fireEvent.change(screen.getByLabelText('Nhập lại mật khẩu mới'), { target: { value: 'Ngoaingu3k@123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu mật khẩu và bắt đầu học' }));

    expect(screen.getByText('Mật khẩu mới phải khác mật khẩu được cấp.')).toBeInTheDocument();
    expect(updateUser).not.toHaveBeenCalled();
  });

  it('đổi xong thì trang cuộn lại được dù lúc mở trang đang bị hộp đăng nhập khóa cuộn', async () => {
    // Hộp đăng nhập vừa đóng nhưng chưa kịp trả lại cuộn trang.
    document.documentElement.style.overflow = 'hidden';
    updateUser.mockResolvedValue({ error: null });
    render(<ForcePasswordChange />);

    fireEvent.change(screen.getByLabelText('Mật khẩu mới'), { target: { value: 'matkhaumoi1' } });
    fireEvent.change(screen.getByLabelText('Nhập lại mật khẩu mới'), { target: { value: 'matkhaumoi1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu mật khẩu và bắt đầu học' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(updateUser).toHaveBeenCalledWith({ password: 'matkhaumoi1', data: { must_change_password: false } });
    expect(document.documentElement.style.overflow).toBe('');
    expect(document.getElementById('root')?.hasAttribute('inert') ?? false).toBe(false);
  });
});
