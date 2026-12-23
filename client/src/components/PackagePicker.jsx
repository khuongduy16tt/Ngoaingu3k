import React, { useId } from 'react';
import { formatVnd } from '../lib/money';

// originalPrice / originalTutoringPrice: giá niêm yết gạch ngang (không bắt buộc).
export function PackagePicker({
  price,
  tutoringPrice,
  originalPrice = 0,
  originalTutoringPrice = 0,
  withTutoring,
  onChange,
  courseLabel = 'Khóa học video'
}) {
  const name = useId();

  if (!tutoringPrice) {
    return null;
  }

  const options = [
    { value: false, label: courseLabel, amount: price, original: originalPrice },
    { value: true, label: 'Khóa học cùng giảng viên', amount: tutoringPrice, original: originalTutoringPrice }
  ];

  return (
    <fieldset className="package-picker" aria-label="Chọn gói">
      {options.map((option) => (
        <label key={String(option.value)} className={`package-picker__option ${withTutoring === option.value ? 'is-active' : ''}`}>
          <input
            type="radio"
            name={name}
            checked={withTutoring === option.value}
            onChange={() => onChange(option.value)}
          />
          <span>{option.label}</span>
          <div className="package-picker__amount">
            <strong>{formatVnd(option.amount)}</strong>
            {option.original > option.amount ? <s>{formatVnd(option.original)}</s> : null}
          </div>
        </label>
      ))}
    </fieldset>
  );
}
