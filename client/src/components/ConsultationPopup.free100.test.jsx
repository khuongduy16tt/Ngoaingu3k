import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../lib/leadService', () => ({
  submitConsultationRequest: vi.fn(() => Promise.resolve({ message: 'ok' }))
}));

import { submitConsultationRequest } from '../lib/leadService';
import { ConsultationPopup, POPUP_TIME_TRIGGER_MS, FREE100_SOURCE } from './ConsultationPopup';

// Popup "Học ngoại ngữ miễn phí 100%": ảnh → Tìm hiểu thêm → thông tin → Đăng ký ngay → form.
describe('ConsultationPopup — miễn phí 100%', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('đi qua 3 bước và gửi nhãn "Tham gia khóa 100%"', async () => {
    render(<ConsultationPopup />);
    act(() => vi.advanceTimersByTime(POPUP_TIME_TRIGGER_MS));

    expect(screen.getByRole('img', { name: /miễn phí 100%/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tìm hiểu thêm' }));

    expect(screen.getByText(/hoàn tiền 100%/i)).toBeInTheDocument();
    expect(screen.getByText(/90% số buổi/)).toBeInTheDocument();
    expect(screen.getByText('Học đủ 90% thời lượng mỗi bài học')).toBeInTheDocument();
    expect(screen.getByText('Hoàn thành 90% bài tập')).toBeInTheDocument();
    expect(screen.getByText('Đạt chuẩn đầu ra')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Đăng ký ngay' }));

    fireEvent.change(screen.getByLabelText('Họ và tên'), { target: { value: 'Nguyễn Văn A' } });
    fireEvent.change(screen.getByLabelText('Số điện thoại'), { target: { value: '0912345678' } });
    fireEvent.click(screen.getByLabelText('Tiếng Anh · IELTS'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Đăng ký tham gia' }));
    });

    expect(submitConsultationRequest).toHaveBeenCalledWith(
      expect.objectContaining({ fullName: 'Nguyễn Văn A', phone: '0912345678', program: 'IELTS', source: FREE100_SOURCE })
    );
    expect(FREE100_SOURCE).toBe('Tham gia khóa 100%');
  });

  it('thiếu ảnh thì hiện banner chữ thay thế', () => {
    render(<ConsultationPopup />);
    act(() => vi.advanceTimersByTime(POPUP_TIME_TRIGGER_MS));
    fireEvent.error(screen.getByRole('img', { name: /miễn phí 100%/i }));
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByText('Chương trình đặc biệt')).toBeInTheDocument();
  });
});
