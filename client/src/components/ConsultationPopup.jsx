import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { contact } from '../config/contact';
import { ConsultationForm } from './ConsultationForm';

export const POPUP_TIME_TRIGGER_MS = 0;
export const POPUP_SCROLL_TRIGGER_RATIO = 0.3;
// Khoá riêng cho popup miễn phí 100% (không dùng chung khoá popup cũ).
export const POPUP_SESSION_KEY = 'ngoaingu3k-free100-popup-shown';
export const FREE100_SUBMITTED_KEY = 'ngoaingu3k-free100-submitted';
// Popup "Học ngoại ngữ miễn phí 100%": ảnh → thông tin chương trình → form
// (Đăng ký ngay → trang khóa học · Liên hệ tư vấn → gửi form) → lời cảm ơn + số điện thoại.
// Ảnh banner NGANG 3:2 (vd. 1536x1024) đặt tại client/public/images/home/popup-mien-phi-100.webp; nếu thiếu
// ảnh thì hiện banner dựng bằng chữ thay thế.
export const FREE100_BANNER_SRC = '/images/home/popup-mien-phi-100.webp';
export const FREE100_SOURCE = 'Tham gia khóa 100%';

function hasSubmittedFree100() {
  try {
    return localStorage.getItem(FREE100_SUBMITTED_KEY) === '1';
  } catch {
    return false;
  }
}

function wasShownThisSession() {
  try {
    return sessionStorage.getItem(POPUP_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

function markShownThisSession() {
  try {
    sessionStorage.setItem(POPUP_SESSION_KEY, '1');
  } catch {
    // Trình duyệt chặn storage: vẫn chỉ hiện 1 lần trong lượt xem này (shownRef).
  }
}

// Popup mời đăng ký tư vấn — bật NGAY khi vừa vào trang chủ (hoặc sớm hơn nếu
// khách cuộn/đưa chuột ra trước). Các tín hiệu:
//   - exit-intent: chuột rời mép trên cửa sổ (chỉ máy có chuột);
//   - đã cuộn ≥ 30% trang;
//   - vừa vào trang (hiện ngay).
// Tối đa 1 lần mỗi phiên (sessionStorage). Hiện với cả người đã đăng nhập.
// Không bật với người đã gửi form của chính popup này, hoặc khi đang có hộp thoại .consult-popup khác mở
// (nút "Tư vấn" nổi) — trường hợp cuối chỉ bỏ qua nhịp đó, chưa tiêu lượt.
// CHỈ dựng ở trang chủ (xem AppLayout).
// isSignedIn: giữ tham số cho AppLayout, nhưng popup khuyến mãi hiện với mọi người.
export function ConsultationPopup() {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState('banner');
  const [imageOk, setImageOk] = useState(true);
  const shownRef = useRef(false);
  const closeButtonRef = useRef(null);
  const returnFocusRef = useRef(null);

  useEffect(() => {
    if (shownRef.current || wasShownThisSession() || hasSubmittedFree100()) {
      return undefined;
    }

    function trigger() {
      if (shownRef.current || hasSubmittedFree100()) return;
      if (document.querySelector('.consult-popup')) return;
      shownRef.current = true;
      markShownThisSession();
      cleanup();
      returnFocusRef.current = document.activeElement;
      setOpen(true);
    }

    function onScroll() {
      const scrollable = document.documentElement.scrollHeight - window.innerHeight;
      if (scrollable > 0 && window.scrollY / scrollable >= POPUP_SCROLL_TRIGGER_RATIO) trigger();
    }

    function onMouseOut(event) {
      if (!event.relatedTarget && event.clientY <= 0) trigger();
    }

    const timer = setTimeout(trigger, POPUP_TIME_TRIGGER_MS);
    window.addEventListener('scroll', onScroll, { passive: true });
    const hasMouse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: fine)').matches;
    if (hasMouse) document.addEventListener('mouseout', onMouseOut);

    function cleanup() {
      clearTimeout(timer);
      window.removeEventListener('scroll', onScroll);
      document.removeEventListener('mouseout', onMouseOut);
    }
    return cleanup;
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    closeButtonRef.current?.focus();

    function onKeyDown(event) {
      if (event.key === 'Escape') {
        setOpen(false);
        setStep('banner');
      }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      returnFocusRef.current?.focus?.();
    };
  }, [open]);

  function handleFormSuccess() {
    try {
      localStorage.setItem(FREE100_SUBMITTED_KEY, '1');
    } catch {
      // ignore storage failures
    }
    // Không tự đóng: khách cần thời gian xem/bấm gọi số điện thoại.
    setStep('done');
    closeButtonRef.current?.focus();
  }

  function closePopup() {
    setOpen(false);
    setStep('banner');
  }

  if (!open) {
    return null;
  }

  return (
    <div
      className="consult-popup"
      role="dialog"
      aria-modal="true"
      aria-label="Quảng cáo đăng ký tư vấn"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          closePopup();
        }
      }}
    >
      <div className={`consult-popup__card free100 free100--${step}`}>
        <button
          ref={closeButtonRef}
          type="button"
          className="consult-popup__close"
          onClick={closePopup}
          aria-label="Đóng"
        >
          ✕
        </button>

        {step === 'banner' ? (
          <div className="free100__banner">
            {imageOk ? (
              <img
                className="free100__image"
                src={FREE100_BANNER_SRC}
                alt="Học ngoại ngữ miễn phí 100%"
                width="1536"
                height="1024"
                onError={() => setImageOk(false)}
              />
            ) : (
              <div className="free100__fallback">
                <span className="free100__tag">Chương trình đặc biệt</span>
                <strong className="free100__title">
                  <span className="free100__nowrap">Học ngoại ngữ</span>
                  <br />
                  <span className="free100__nowrap">miễn phí <span>100%</span></span>
                </strong>
                <span className="free100__sub">Tiếng Anh · Tiếng Trung</span>
              </div>
            )}
            <button type="button" className="button free100__cta" onClick={() => setStep('info')}>
              Tìm hiểu thêm
            </button>
          </div>
        ) : null}

        {step === 'info' ? (
          <div className="free100__info">
            <h2>
              <span className="free100__nowrap">Học ngoại ngữ</span> <span className="free100__nowrap">hoàn tiền 100%</span>
            </h2>
            <p className="consult-popup__lead">Hoàn lại toàn bộ học phí khi bạn:</p>
            <ol className="free100__rules">
              <li>Tham gia đủ 90% số buổi học</li>
              <li>Học đủ 90% thời lượng mỗi bài học</li>
              <li>Hoàn thành 90% bài tập</li>
              <li>Đạt chuẩn đầu ra</li>
            </ol>
            <button type="button" className="button free100__cta" onClick={() => setStep('form')}>
              Đăng ký ngay
            </button>
          </div>
        ) : null}

        {step === 'form' ? (
          <div className="free100__form">
            <h2>Đăng ký khóa hoàn tiền 100%</h2>
            <p className="consult-popup__lead">Để lại thông tin, giảng viên gọi tư vấn trong 24h.</p>
            <ConsultationForm
              onSuccess={handleFormSuccess}
              source={FREE100_SOURCE}
              needs={FREE100_SOURCE}
              submitLabel="Liên hệ tư vấn"
              extraAction={
                <Link to="/courses" className="button free100__cta" onClick={closePopup}>
                  Đăng ký ngay
                </Link>
              }
            />
          </div>
        ) : null}

        {step === 'done' ? (
          <div className="free100__done">
            <h2>Cảm ơn bạn</h2>
            <p className="consult-popup__lead" role="status">
              Đã nhận được thông tin, bộ phận tư vấn sẽ liên hệ với bạn sớm nhất.
            </p>
            <p className="free100__phone-label">Hoặc gọi ngay cho chúng tôi:</p>
            <a className="button free100__cta" href={`tel:${contact.phone}`}>
              {contact.phoneDisplay}
            </a>
          </div>
        ) : null}
      </div>
    </div>
  );
}
