import React from 'react';
import { discountPercent } from '../lib/comboPricing';
import { courseListPrice } from '../lib/courseListPrice';
import { formatVnd } from '../lib/money';

// Giá khóa lẻ, cùng kiểu với combo: giá niêm yết gạch ngang + -xx% ở trên, giá
// bán ở dưới. Khóa đã mua chỉ hiện giá bán.
export function CoursePrice({ course, withTutoring = false, isOwned = false }) {
  const tutoring = withTutoring && !isOwned;
  const price = tutoring ? course.tutoringPriceValue : course.priceValue;
  const original = isOwned ? 0 : courseListPrice(course.id, tutoring);
  const percent = discountPercent(price, original);

  return (
    <div className="combo-price">
      {percent > 0 ? (
        <span className="combo-price__was">
          <s>{formatVnd(original)}</s>
          <b className="combo-price__off">-{percent}%</b>
        </span>
      ) : null}
      <strong>{tutoring ? formatVnd(price) : course.price}</strong>
    </div>
  );
}
