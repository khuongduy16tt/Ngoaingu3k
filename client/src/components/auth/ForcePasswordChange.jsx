import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../../providers/AuthProvider';
import { useAuthModal } from '../../providers/AuthModalProvider';
import { BrandLogo } from '../BrandLogo';
import { MANAGED_ACCOUNT_DEFAULT_PASSWORD, getDisplayLogin, mustChangePassword } from '../../lib/accountLogin';
import { toVietnameseAuthError } from './authHelpers';

// Tài khoản trung tâm tạo sẵn (mật khẩu gốc Ngoaingu3k@123) phải đổi mật khẩu
// trước khi học. Hộp thoại không có nút đóng — chỉ đổi mật khẩu hoặc đăng xuất.
// Dùng lại giao diện của hộp thoại đăng nhập (login-modal.css).

export function ForcePasswordChange() {
  const auth = useAuth();
  const { isOpen: loginModalOpen } = useAuthModal();
  const ids = useId();
  const panelRef = useRef(null);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState('');
  // Đổi xong thì ẩn ngay, không đợi phiên đăng nhập cập nhật lại cờ.
  const [doneForUserId, setDoneForUserId] = useState('');

  const user = auth.session?.user;
  const open = Boolean(
    user && !auth.isMockMode && mustChangePassword(user) && doneForUserId !== user.id && !loginModalOpen
  );

  // Hộp này mở ngay khi hộp đăng nhập vừa đóng — lúc đó hộp đăng nhập vẫn đang
  // khóa cuộn và sắp trả lại. Không "ghi nhớ rồi trả lại" kiểu thường được: ghi
  // nhớ trúng trạng thái đang khóa thì đổi mật khẩu xong trang bị khóa cuộn luôn.
  // Nên khóa lại sau khi hộp đăng nhập đã đóng hẳn, và đóng thì luôn mở khóa.
  useLayoutEffect(() => {
    if (!open) return undefined;
    const root = document.getElementById('root');
    const html = document.documentElement;
    const lock = () => {
      html.style.overflow = 'hidden';
      root?.setAttribute('inert', '');
    };
    lock();
    const relockTimer = setTimeout(lock, 300);
    return () => {
      clearTimeout(relockTimer);
      html.style.overflow = '';
      document.body.style.overflow = '';
      root?.removeAttribute('inert');
    };
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const frame = requestAnimationFrame(() => panelRef.current?.querySelector('input')?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open]);

  if (!open || typeof document === 'undefined') return null;

  function validate() {
    const nextErrors = {};
    if (!password) nextErrors.password = 'Vui lòng nhập mật khẩu mới.';
    else if (password.length < 6) nextErrors.password = 'Mật khẩu cần ít nhất 6 ký tự.';
    else if (password === MANAGED_ACCOUNT_DEFAULT_PASSWORD)
      nextErrors.password = 'Mật khẩu mới phải khác mật khẩu được cấp.';
    if (!nextErrors.password && confirmPassword !== password) nextErrors.confirmPassword = 'Hai mật khẩu chưa khớp nhau.';
    setErrors(nextErrors);
    const first = Object.keys(nextErrors)[0];
    if (first) panelRef.current?.querySelector(`[data-field="${first}"]`)?.focus();
    return !first;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (busy || !validate()) return;

    setBusy(true);
    setMessage('');
    const { error } = await auth.supabase.auth.updateUser({
      password,
      data: { must_change_password: false }
    });
    setBusy(false);

    if (error) {
      setMessage(toVietnameseAuthError(error, 'Chưa đổi được mật khẩu. Vui lòng thử lại.'));
      return;
    }
    setDoneForUserId(user.id);
  }

  const login = user.user_metadata?.username || getDisplayLogin(user.email);

  return createPortal(
    <div className="login-modal" data-state="open">
      <div className="login-modal__backdrop" aria-hidden="true" />
      <div className="login-modal__scroller">
        <div
          ref={panelRef}
          className="login-modal__panel"
          role="dialog"
          aria-modal="true"
          aria-labelledby={`${ids}-title`}
          aria-describedby={`${ids}-desc`}
        >
          <div className="login-modal__view">
            <header className="login-modal__head">
              <BrandLogo className="login-modal__logo" variant="color" />
              <h2 id={`${ids}-title`}>Đổi mật khẩu trước khi học</h2>
              <p id={`${ids}-desc`}>
                Tài khoản <strong>{login}</strong> đang dùng mật khẩu do trung tâm cấp. Hãy đặt mật khẩu riêng của bạn để
                bắt đầu học.
              </p>
            </header>

            <form className="login-modal__form" onSubmit={handleSubmit} noValidate>
              {message ? (
                <div className="login-modal__message login-modal__message--error" role="alert">
                  {message}
                </div>
              ) : null}

              <div className={`login-modal__field ${errors.password ? 'has-error' : ''}`}>
                <div className="login-modal__label-row">
                  <label htmlFor={`${ids}-password`}>Mật khẩu mới</label>
                </div>
                <div className="login-modal__password">
                  <input
                    id={`${ids}-password`}
                    data-field="password"
                    className="login-modal__input"
                    type={visible ? 'text' : 'password'}
                    placeholder="Ít nhất 6 ký tự"
                    value={password}
                    onChange={(event) => {
                      setPassword(event.target.value);
                      setErrors((previous) => ({ ...previous, password: '' }));
                    }}
                    autoComplete="new-password"
                    aria-invalid={errors.password ? true : undefined}
                    aria-describedby={errors.password ? `${ids}-password-error` : undefined}
                    disabled={busy}
                  />
                  <button
                    type="button"
                    className="login-modal__eye"
                    onClick={() => setVisible((value) => !value)}
                    aria-label={visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    aria-pressed={visible}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z" />
                      <circle cx="12" cy="12" r="2.8" />
                      {visible ? null : <path d="M4 20 20 4" />}
                    </svg>
                  </button>
                </div>
                {errors.password ? (
                  <p id={`${ids}-password-error`} className="login-modal__field-error">
                    {errors.password}
                  </p>
                ) : null}
              </div>

              <div className={`login-modal__field ${errors.confirmPassword ? 'has-error' : ''}`}>
                <div className="login-modal__label-row">
                  <label htmlFor={`${ids}-confirm`}>Nhập lại mật khẩu mới</label>
                </div>
                <input
                  id={`${ids}-confirm`}
                  data-field="confirmPassword"
                  className="login-modal__input"
                  type={visible ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(event) => {
                    setConfirmPassword(event.target.value);
                    setErrors((previous) => ({ ...previous, confirmPassword: '' }));
                  }}
                  autoComplete="new-password"
                  aria-invalid={errors.confirmPassword ? true : undefined}
                  aria-describedby={errors.confirmPassword ? `${ids}-confirm-error` : undefined}
                  disabled={busy}
                />
                {errors.confirmPassword ? (
                  <p id={`${ids}-confirm-error`} className="login-modal__field-error">
                    {errors.confirmPassword}
                  </p>
                ) : null}
              </div>

              <button type="submit" className="login-modal__submit" disabled={busy} aria-busy={busy}>
                {busy ? <span className="login-modal__spinner" aria-hidden="true" /> : null}
                {busy ? 'Đang lưu...' : 'Lưu mật khẩu và bắt đầu học'}
              </button>
            </form>

            <p className="login-modal__switch">
              Không phải tài khoản của bạn?{' '}
              <button type="button" className="login-modal__text-button" onClick={() => auth.signOut()} disabled={busy}>
                Đăng xuất
              </button>
            </p>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
