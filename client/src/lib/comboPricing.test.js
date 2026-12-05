import { describe, expect, it } from 'vitest';
import { priceAfterDiscount, quoteCombo, savingsPercent, sumListPrice } from './comboPricing';

const HSK1 = { id: 'hsk1', price: 900000 };
const HSK2 = { id: 'hsk2', price: 900000 };
const HSK3 = { id: 'hsk3', price: 1199000 };

describe('comboPricing (client)', () => {
  it('tổng giá lẻ và % tiết kiệm', () => {
    const total = sumListPrice([HSK1, HSK2, HSK3]);
    expect(total).toBe(2999000);
    expect(savingsPercent(2500000, total)).toBe(16);
    expect(savingsPercent(3000000, total)).toBe(0);
  });

  it('giá sau giảm làm tròn xuống tới nghìn đồng', () => {
    expect(priceAfterDiscount(2999000, 10)).toBe(2699000);
    expect(priceAfterDiscount(1800000, 15)).toBe(1530000);
  });

  it('đã có HSK 1 thì chỉ trả phần còn lại, khớp server', () => {
    const quote = quoteCombo(1600000, [HSK1, HSK2], ['hsk1']);
    expect(quote.amount).toBe(800000);
  });
});

describe('giá gốc combo (gạch ngang)', () => {
  it('làm tròn lên đuôi 999.000 và luôn cao hơn giá bán', async () => {
    const { comboOriginalPrice, discountPercent } = await import('./comboPricing');
    expect(comboOriginalPrice(6398000, 6398000)).toBe(6999000);
    expect(comboOriginalPrice(1800000, 1800000)).toBe(1999000);
    expect(comboOriginalPrice(2999000, 2999000)).toBe(3999000);
    expect(comboOriginalPrice(4000000, 3500000)).toBe(4999000);
    expect(comboOriginalPrice(2500000, 2999000)).toBe(2999000);
    expect(comboOriginalPrice(0, 1000000)).toBe(0);
    expect(discountPercent(6398000, 6999000)).toBe(9);
    expect(discountPercent(1800000, 1999000)).toBe(10);
    expect(discountPercent(5000000, 5000000)).toBe(0);
  });
});
