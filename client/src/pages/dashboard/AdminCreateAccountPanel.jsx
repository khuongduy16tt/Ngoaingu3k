import React, { useMemo, useState } from 'react';
import ReactDOM from 'react-dom';
import { apiFetch } from '../../lib/api';
import { toFriendlyError } from '../../lib/friendlyError';
import {
  MANAGED_ACCOUNT_DEFAULT_PASSWORD,
  MANAGED_USERNAME_PREFIX,
  generateUsernameSuffix,
  isValidUsernameSuffix
} from '../../lib/accountLogin';

const STATUS_LABELS = { published: 'Đang bán', draft: 'Bản nháp', hidden: 'Đang ẩn' };

function getCourseValue(course) {
  return String(course.databaseId || course.id);
}

// Admin tạo sẵn tài khoản cho khách: tên đăng nhập ngẫu nhiên, mật khẩu gốc
// Ngoaingu3k@123, tick các khóa sẽ mở sẵn. Khách đăng nhập lần đầu sẽ phải đổi
// mật khẩu (ForcePasswordChange).
export function AdminCreateAccountPanel({ courses = [], accessToken, onCreated }) {
  const [open, setOpen] = useState(false);
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [courseSearch, setCourseSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState(null);
  const [copied, setCopied] = useState(false);

  const visibleCourses = useMemo(() => {
    const keyword = courseSearch.trim().toLowerCase();
    return courses.filter((course) => !keyword || String(course.title || '').toLowerCase().includes(keyword));
  }, [courseSearch, courses]);

  const selectedCourses = courses.filter((course) => selectedIds.includes(getCourseValue(course)));

  function openPanel() {
    setUsername(generateUsernameSuffix());
    setFullName('');
    setPhone('');
    setCourseSearch('');
    setSelectedIds([]);
    setError('');
    setCreated(null);
    setCopied(false);
    setOpen(true);
  }

  function closePanel() {
    if (busy) return;
    setOpen(false);
  }

  function toggleCourse(course) {
    const value = getCourseValue(course);
    setSelectedIds((previous) =>
      previous.includes(value) ? previous.filter((id) => id !== value) : [...previous, value]
    );
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (busy) return;

    if (!isValidUsernameSuffix(username)) {
      setError('Phần sau StudentNN3k@ gồm 4–10 chữ hoặc số.');
      return;
    }
    if (!selectedIds.length) {
      setError('Hãy tick ít nhất một khóa học để mở sẵn cho khách.');
      return;
    }

    setBusy(true);
    setError('');
    try {
      const response = await apiFetch('/api/admin/accounts', {
        method: 'POST',
        token: accessToken,
        body: {
          username: `${MANAGED_USERNAME_PREFIX}${username.trim().toUpperCase()}`,
          fullName: fullName.trim(),
          phone: phone.trim(),
          courseIds: selectedIds
        }
      });
      setCreated({
        username: response.username,
        password: response.password || MANAGED_ACCOUNT_DEFAULT_PASSWORD,
        fullName: fullName.trim(),
        courses: selectedCourses.map((course) => course.title)
      });
      onCreated?.();
    } catch (requestError) {
      setError(toFriendlyError(requestError, 'Chưa tạo được tài khoản. Vui lòng thử lại.'));
    } finally {
      setBusy(false);
    }
  }

  async function copyCredentials() {
    if (!created) return;
    const text = `Tên đăng nhập: ${created.username}\nMật khẩu: ${created.password}\nĐăng nhập tại: ${window.location.origin}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <>
      <button type="button" className="button teacher-console-primary" onClick={openPanel}>
        + Tạo tài khoản cho khách
      </button>

      {open
        ? ReactDOM.createPortal(
            <div className="payment-screen" role="dialog" aria-modal="true" aria-label="Tạo tài khoản cho khách">
              <button type="button" className="payment-screen__backdrop" onClick={closePanel} aria-label="Đóng" />
              <div className="payment-screen__panel content-card content-card--enterprise admin-create-account">
                <div className="section-head">
                  <div>
                    <span className="eyebrow">Quản lý người dùng</span>
                    <h2>{created ? 'Đã tạo tài khoản' : 'Tạo tài khoản cho khách'}</h2>
                  </div>
                  <button type="button" className="button-ghost" onClick={closePanel} disabled={busy}>
                    Đóng
                  </button>
                </div>

                {created ? (
                  <div className="admin-create-account__result">
                    <p>Gửi thông tin này cho khách. Lần đầu đăng nhập, khách sẽ được yêu cầu đổi mật khẩu.</p>
                    <dl className="admin-create-account__credentials">
                      <div>
                        <dt>Tên đăng nhập</dt>
                        <dd>{created.username}</dd>
                      </div>
                      <div>
                        <dt>Mật khẩu</dt>
                        <dd>{created.password}</dd>
                      </div>
                      {created.fullName ? (
                        <div>
                          <dt>Họ tên</dt>
                          <dd>{created.fullName}</dd>
                        </div>
                      ) : null}
                      <div>
                        <dt>Khóa học đã mở</dt>
                        <dd>{created.courses.join(', ')}</dd>
                      </div>
                    </dl>
                    <div className="admin-create-account__actions">
                      <button type="button" className="button teacher-console-primary" onClick={copyCredentials}>
                        {copied ? 'Đã sao chép' : 'Sao chép thông tin đăng nhập'}
                      </button>
                      <button type="button" className="button-ghost" onClick={openPanel}>
                        Tạo tài khoản khác
                      </button>
                    </div>
                  </div>
                ) : (
                  <form className="admin-create-account__form" onSubmit={handleSubmit} noValidate>
                    <div className="dashboard-form__grid">
                      <label className="auth-field admin-create-account__username-field">
                        <span>Tên đăng nhập</span>
                        <div className="admin-create-account__username">
                          <span className="admin-create-account__prefix">{MANAGED_USERNAME_PREFIX}</span>
                          <input
                            value={username}
                            onChange={(event) =>
                              setUsername(event.target.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase())
                            }
                            maxLength={10}
                            aria-label="Phần sau StudentNN3k@"
                            disabled={busy}
                          />
                          <button
                            type="button"
                            className="button-ghost"
                            onClick={() => setUsername(generateUsernameSuffix())}
                            disabled={busy}
                          >
                            Đổi tên khác
                          </button>
                        </div>
                      </label>
                      <label className="auth-field">
                        <span>Mật khẩu ban đầu</span>
                        <input value={MANAGED_ACCOUNT_DEFAULT_PASSWORD} readOnly />
                      </label>
                      <label className="auth-field">
                        <span>Họ tên khách (không bắt buộc)</span>
                        <input value={fullName} onChange={(event) => setFullName(event.target.value)} disabled={busy} />
                      </label>
                      <label className="auth-field">
                        <span>Số điện thoại (không bắt buộc)</span>
                        <input
                          type="tel"
                          inputMode="tel"
                          value={phone}
                          onChange={(event) => setPhone(event.target.value)}
                          disabled={busy}
                        />
                      </label>
                    </div>

                    <div className="admin-transfer-picker">
                      <div className="admin-transfer-picker__head">
                        <strong>
                          Khóa học mở sẵn ({selectedIds.length}/{courses.length})
                        </strong>
                        <input
                          type="search"
                          className="admin-create-account__search"
                          placeholder="Tìm khóa học..."
                          value={courseSearch}
                          onChange={(event) => setCourseSearch(event.target.value)}
                        />
                      </div>
                      {visibleCourses.length ? (
                        <div className="admin-transfer-list">
                          {visibleCourses.map((course) => (
                            <label key={getCourseValue(course)} className="admin-transfer-item">
                              <input
                                type="checkbox"
                                checked={selectedIds.includes(getCourseValue(course))}
                                onChange={() => toggleCourse(course)}
                                disabled={busy}
                              />
                              <span>
                                <strong>{course.title}</strong>
                                <small>{STATUS_LABELS[course.status] || course.status}</small>
                              </span>
                            </label>
                          ))}
                        </div>
                      ) : (
                        <p className="admin-note">Không có khóa học phù hợp.</p>
                      )}
                    </div>

                    {error ? (
                      <p className="admin-create-account__error" role="alert">
                        {error}
                      </p>
                    ) : null}

                    <div className="admin-create-account__actions">
                      <button type="submit" className="button teacher-console-primary" disabled={busy}>
                        {busy ? 'Đang tạo...' : 'Tạo tài khoản'}
                      </button>
                      <button type="button" className="button-ghost" onClick={closePanel} disabled={busy}>
                        Hủy
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>,
            document.body
          )
        : null}
    </>
  );
}
