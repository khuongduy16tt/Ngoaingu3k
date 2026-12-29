import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

vi.mock('../lib/leadService', () => ({
  submitConsultationRequest: vi.fn(() => Promise.resolve({ message: 'ok' }))
}));

import { contact } from '../config/contact';
import { submitConsultationRequest } from '../lib/leadService';
import { ConsultationPopup, POPUP_TIME_TRIGGER_MS, FREE100_SOURCE } from './ConsultationPopup';

// Popup "Học ngoại ngữ miễn phí 100%": ảnh → Tìm hiểu thêm → thông tin → Đăng ký ngay → form
// (Đăng ký ngay → /courses · Liên hệ tư vấn → gửi form, hiện số điện thoại).
function Path() {
  return <span data-testid="path">{useLocation().pathname}</span>;
}

function moBuocForm() {
  render(
    <MemoryRouter initialEntries={['/home']}>
      <ConsultationPopup />
      <Path />
    </MemoryRouter>
  );
  act(() => vi.advanceTimersByTime(POPUP_TIME_TRIGGER_MS));
  fireEvent.click(screen.getByRole('button', { name: 'Tìm hiểu thêm' }));
  fireEvent.click(screen.getByRole('button', { name: 'Đăng ký ngay' }));
}

describe('ConsultationPopup — miễn phí 100%', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    submitConsultationRequest.mockClear();
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('đi qua 3 bước và gửi nhãn "Tham gia khóa 100%"', async () => {
    render(<MemoryRouter><ConsultationPopup /></MemoryRouter>);
    act(() => vi.advanceTimersByTime(POPUP_TIME_TRIGGER_MS));

    expect(screen.getByRole('img', { name: /miễn phí 100%/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tìm hiểu thêm' }));

    expect(screen.getByText(/hoàn tiền 100%/i)).toBeInTheDocument();
    expect(screen.getByText(/90% số bài học/)).toBeInTheDocument();
    expect(screen.getByText('Học đủ 90% thời lượng mỗi bài học')).toBeInTheDocument();
    expect(screen.getByText('Hoàn thành 90% bài tập')).toBeInTheDocument();
    expect(screen.getByText('Đạt chuẩn đầu ra')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Đăng ký ngay' }));

    fireEvent.change(screen.getByLabelText('Họ và tên'), { target: { value: 'Nguyễn Văn A' } });
    fireEvent.change(screen.getByLabelText('Số điện thoại'), { target: { value: '0912345678' } });
    fireEvent.click(screen.getByLabelText('Tiếng Anh · IELTS'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Liên hệ tư vấn' }));
    });

    expect(submitConsultationRequest).toHaveBeenCalledWith(
      expect.objectContaining({ fullName: 'Nguyễn Văn A', phone: '0912345678', program: 'IELTS', source: FREE100_SOURCE })
    );
    expect(FREE100_SOURCE).toBe('Tham gia khóa 100%');

    // Hiện lời nhắn + số điện thoại và không tự đóng.
    act(() => vi.advanceTimersByTime(10000));
    expect(screen.getByRole('status')).toHaveTextContent('bộ phận tư vấn sẽ liên hệ với bạn sớm nhất');
    expect(screen.getByRole('link', { name: contact.phoneDisplay })).toHaveAttribute('href', `tel:${contact.phone}`);
  });

  it('"Đăng ký ngay" ở bước form: sang trang khóa học, không gửi form', () => {
    moBuocForm();
    fireEvent.click(screen.getByRole('link', { name: 'Đăng ký ngay' }));
    expect(screen.getByTestId('path')).toHaveTextContent('/courses');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(submitConsultationRequest).not.toHaveBeenCalled();
  });

  it('gửi lỗi: giữ nguyên form, không báo đã nhận thông tin', async () => {
    submitConsultationRequest.mockRejectedValueOnce(new Error('Không thể gửi thông tin lúc này.'));
    moBuocForm();
    fireEvent.change(screen.getByLabelText('Họ và tên'), { target: { value: 'Nguyễn Văn A' } });
    fireEvent.change(screen.getByLabelText('Số điện thoại'), { target: { value: '0912345678' } });
    fireEvent.click(screen.getByLabelText('Tiếng Trung · HSK'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Liên hệ tư vấn' }));
    });
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('Cảm ơn bạn')).not.toBeInTheDocument();
  });

  it('thiếu ảnh thì hiện banner chữ thay thế', () => {
    render(<ConsultationPopup />);
    act(() => vi.advanceTimersByTime(POPUP_TIME_TRIGGER_MS));
    fireEvent.error(screen.getByRole('img', { name: /miễn phí 100%/i }));
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByText('Chương trình đặc biệt')).toBeInTheDocument();
  });
});
