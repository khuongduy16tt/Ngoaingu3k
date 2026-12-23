import { describe, expect, it } from 'vitest';
import { discountPercent } from './comboPricing';
import { courseListPrice } from './courseListPrice';

describe('giá niêm yết khóa lẻ', () => {
  it.each([
    ['hsk-1-tieng-trung-nen-tang', false, 900000],
    ['hsk-2', true, 1200000],
    ['hsk-3', false, 1199000],
    ['hsk-4', true, 1600000],
    ['hsk-5', false, 2200000],
    ['ielts-co-ban', false, 1600000],
    ['ielts-trung-cap', false, 1800000],
    ['hsk-5', true, 2725000],
    ['ielts-nen-tang', true, 3300000],
    ['ielts-co-ban', true, 3300000],
    ['ielts-trung-cap', true, 3600000]
  ])('%s (dạy kèm: %s) giảm 20%%', (slug, withTutoring, price) => {
    expect(discountPercent(price, courseListPrice(slug, withTutoring))).toBe(20);
  });

  it('khóa chưa khai báo thì không có giá niêm yết', () => {
    expect(courseListPrice('khoa-moi')).toBe(0);
  });
});
