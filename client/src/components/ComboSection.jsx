import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { formatVnd } from '../lib/money';
import { comboOriginalPrice, discountPercent, quoteCombo, sumListPrice } from '../lib/comboPricing';
import { comboPricingCourses } from '../lib/comboService';
import { handleRemoteImageError, supabaseImageSrcSet, supabaseImageUrl } from '../lib/imageCdn';
import { PackagePicker } from './PackagePicker';
import { AuthModalLink } from '../providers/AuthModalProvider';

// Ảnh riêng của combo đặt ở client/public/images/combos/<slug>.jpg (vd
// combo-hsk-1-2.jpg). Chưa có file thì dùng ảnh khóa cao nhất trong combo.
// Thay ảnh thì tăng số này: trình duyệt nhớ ảnh cũ tới 30 ngày.
const COMBO_IMAGE_VERSION = 2;

function comboImageSrc(combo) {
  return combo.slug ? `/images/combos/${combo.slug}.jpg?v=${COMBO_IMAGE_VERSION}` : '';
}

function fallbackBanner(combo) {
  const withBanner = combo.courses.filter((course) => course.bannerUrl);
  return withBanner.length ? withBanner[withBanner.length - 1].bannerUrl : '';
}

function ComboMedia({ combo }) {
  const ownImage = comboImageSrc(combo);
  const banner = fallbackBanner(combo);
  const [useOwnImage, setUseOwnImage] = useState(Boolean(ownImage));

  return (
    <div className="combo-card__media">
      {useOwnImage ? (
        <img
          src={ownImage}
          alt={combo.title}
          loading="lazy"
          decoding="async"
          width={1600}
          height={800}
          onError={() => setUseOwnImage(false)}
        />
      ) : banner ? (
        <img
          src={supabaseImageUrl(banner, { width: 800 })}
          srcSet={supabaseImageSrcSet(banner)}
          sizes="(max-width: 700px) 100vw, 320px"
          onError={handleRemoteImageError(banner)}
          alt={combo.title}
          loading="lazy"
          decoding="async"
          width={1600}
          height={800}
        />
      ) : null}
      {useOwnImage ? null : <span className="combo-card__count">Combo {combo.courses.length} khóa</span>}
    </div>
  );
}

// Giá gốc gạch ngang + % giảm + giá bán, dùng chung cho thẻ và bảng báo giá.
function ComboPrice({ price, listTotal, size = 'lg' }) {
  const original = comboOriginalPrice(price, listTotal);
  const percent = discountPercent(price, original);

  return (
    <div className={`combo-price combo-price--${size}`}>
      {percent > 0 ? (
        <span className="combo-price__was">
          <s>{formatVnd(original)}</s>
          <b className="combo-price__off">-{percent}%</b>
        </span>
      ) : null}
      <strong className="combo-price__now">{formatVnd(price)}</strong>
    </div>
  );
}

function shortCourseName(title) {
  return String(title || '').split(/\s+-\s+/)[0];
}

function ComboQuote({
  combo,
  ownedIds,
  pricingCourses,
  initialTutoring,
  authSession,
  currentRole,
  isPurchasing,
  onPurchase,
  onClose
}) {
  const [withTutoring, setWithTutoring] = useState(initialTutoring);
  const listTotal = sumListPrice(pricingCourses);
  const tutoringListTotal = combo.tutoringPrice
    ? pricingCourses.reduce((sum, course) => sum + (course.tutoringPrice || course.price), 0)
    : 0;
  const ownsAll = ownedIds.length === combo.courses.length;
  const ownsSome = ownedIds.length > 0 && !ownsAll;
  const { amount: payable } = quoteCombo(combo.price, pricingCourses, ownedIds);
  const canBuy = !ownsAll || (withTutoring && combo.tutoringPrice);

  useEffect(() => {
    function handleKey(event) {
      if (event.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [onClose]);

  // Đưa ra body: thẻ combo có transform khi hover làm position: fixed bị lệch.
  return createPortal(
    <div className="payment-screen combo-quote" role="dialog" aria-modal="true" aria-label={`Báo giá ${combo.title}`}>
      <button type="button" className="payment-screen__backdrop" onClick={onClose} aria-label="Đóng báo giá" tabIndex={-1} />
      <div className="payment-screen__panel combo-quote__panel">
        <header className="combo-quote__head">
          <div>
            <span className="eyebrow">Báo giá combo</span>
            <h3>{combo.title}</h3>
            {combo.description ? <p>{combo.description}</p> : null}
          </div>
          <button type="button" className="combo-quote__close" onClick={onClose} aria-label="Đóng">
            ×
          </button>
        </header>

        <table className="combo-quote__table">
          <thead>
            <tr>
              <th scope="col">Khóa học</th>
              <th scope="col">Giá lẻ</th>
            </tr>
          </thead>
          <tbody>
            {combo.courses.map((course) => {
              const owned = ownedIds.includes(String(course.databaseId || course.id));
              return (
                <tr key={course.id} className={owned ? 'is-owned' : ''}>
                  <td>
                    <Link to={`/courses/${course.id}`}>{course.title}</Link>
                  </td>
                  <td>{owned ? 'Đã có' : course.price}</td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <PackagePicker
          price={combo.price}
          tutoringPrice={combo.tutoringPrice}
          withTutoring={withTutoring}
          onChange={setWithTutoring}
        />

        <div className="combo-quote__total">
          <span>Giá combo</span>
          <ComboPrice
            price={withTutoring ? combo.tutoringPrice : combo.price}
            listTotal={withTutoring ? tutoringListTotal : listTotal}
          />
        </div>

        {withTutoring && ownedIds.length ? (
          <p className="combo-quote__note">Khóa bạn đã có chỉ tính phần học cùng giảng viên — số tiền chính xác hiện ở bước thanh toán.</p>
        ) : ownsSome ? (
          <p className="combo-quote__note">
            Bạn đã có {ownedIds.length} khóa trong combo — chỉ cần trả <b>{formatVnd(payable)}</b> cho phần còn lại.
          </p>
        ) : null}

        <div className="combo-quote__actions">
          <button type="button" className="button-ghost" onClick={onClose}>
            Đóng
          </button>
          {!canBuy ? (
            <span className="marketplace-owned-tag">Đã sở hữu đủ combo</span>
          ) : authSession ? (
            <button
              type="button"
              className="button"
              disabled={currentRole !== 'student' || isPurchasing}
              onClick={() => {
                onPurchase(combo, withTutoring);
                onClose();
              }}
            >
              {currentRole !== 'student'
                ? 'Chỉ dành cho học viên'
                : isPurchasing
                  ? 'Đang xử lý...'
                  : withTutoring
                    ? 'Thanh toán combo cùng giảng viên'
                    : 'Thanh toán combo'}
            </button>
          ) : (
            <AuthModalLink className="button">Đăng nhập để mua</AuthModalLink>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

function ComboCard({ combo, ownedCourseIdSet, authSession, currentRole, purchasingId, feedback, onPurchase }) {
  const pricingCourses = comboPricingCourses(combo);
  const listTotal = sumListPrice(pricingCourses);
  const ownedIds = combo.courses
    .filter((course) => ownedCourseIdSet.has(course.id) || ownedCourseIdSet.has(course.databaseId))
    .map((course) => String(course.databaseId || course.id));
  const ownsAll = ownedIds.length === combo.courses.length;
  const ownsSome = ownedIds.length > 0 && !ownsAll;
  const { amount: payable } = quoteCombo(combo.price, pricingCourses, ownedIds);
  const isPurchasing = purchasingId === combo.id;
  // null = đóng; false/true = mở bảng báo giá, chọn sẵn gói video / cùng giảng viên.
  const [quoteTutoring, setQuoteTutoring] = useState(null);

  return (
    <article className={`content-card content-card--enterprise combo-card ${ownsAll ? 'is-owned' : ''}`}>
      <ComboMedia combo={combo} />

      <div className="combo-card__body">
        <h3>{combo.title}</h3>
        {combo.description ? <p className="combo-card__description">{combo.description}</p> : null}
        <p className="combo-card__includes">
          {[...new Set(combo.courses.map((course) => shortCourseName(course.title)))].join(' · ')}
        </p>

        <div className="combo-card__price">
          <ComboPrice price={combo.price} listTotal={listTotal} />
          {ownsSome ? (
            <small>
              Bạn đã có {ownedIds.length} khóa — chỉ cần trả <b>{formatVnd(payable)}</b>.
            </small>
          ) : null}
        </div>

        <div className="combo-card__actions">
          {ownsAll ? (
            <>
              <span className="marketplace-owned-tag">Đã sở hữu đủ combo</span>
              {combo.tutoringPrice ? (
                <button type="button" className="button-ghost" onClick={() => setQuoteTutoring(true)}>
                  Thêm học cùng giảng viên
                </button>
              ) : null}
            </>
          ) : (
            <button type="button" className="button" disabled={isPurchasing} onClick={() => setQuoteTutoring(false)}>
              {isPurchasing ? 'Đang xử lý...' : 'Mua combo'}
            </button>
          )}
        </div>

        {feedback.text && feedback.courseId === combo.id ? (
          <div className="inline-feedback" role="status">
            {feedback.text}
          </div>
        ) : null}
      </div>

      {quoteTutoring !== null ? (
        <ComboQuote
          combo={combo}
          ownedIds={ownedIds}
          pricingCourses={pricingCourses}
          initialTutoring={quoteTutoring}
          authSession={authSession}
          currentRole={currentRole}
          isPurchasing={isPurchasing}
          onPurchase={onPurchase}
          onClose={() => setQuoteTutoring(null)}
        />
      ) : null}
    </article>
  );
}

export function ComboSection({ combos, ...cardProps }) {
  if (!combos.length) {
    return null;
  }

  const groups = [
    { key: 'hsk', label: 'Combo HSK', items: combos.filter((combo) => combo.program === 'hsk') },
    { key: 'ielts', label: 'Combo IELTS', items: combos.filter((combo) => combo.program !== 'hsk') }
  ].filter((group) => group.items.length);

  return (
    <section id="combo" className="marketplace-program-group combo-section">
      <div className="section-head">
        <div className="section-head__copy">
          <span className="eyebrow">Lộ trình</span>
          <h2>Combo khóa học</h2>
        </div>
        <span className="pill">{combos.length} combo</span>
      </div>

      {groups.map((group) => (
        <div key={group.key} className="combo-section__group">
          {groups.length > 1 ? <h3 className="combo-section__label">{group.label}</h3> : null}
          <div className="combo-grid">
            {group.items.map((combo) => (
              <ComboCard key={combo.id} combo={combo} {...cardProps} />
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}
