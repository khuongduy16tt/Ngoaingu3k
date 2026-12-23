// Giá niêm yết từng khóa theo bảng giá của trung tâm — chỉ để HIỂN THỊ gạch
// ngang cạnh giá bán, không ảnh hưởng số tiền thu. Riêng IELTS và HSK 5 kèm dạy
// kèm không có trong bảng giá: tính ngược từ giá bán theo cùng mức giảm 20%.
const LIST_PRICES = {
  'hsk-1-tieng-trung-nen-tang': { course: 1125000, tutoring: 1500000 },
  'hsk-2': { course: 1125000, tutoring: 1500000 },
  'hsk-3': { course: 1500000, tutoring: 2000000 },
  'hsk-4': { course: 1500000, tutoring: 2000000 },
  'hsk-5': { course: 2750000, tutoring: 3400000 },
  'ielts-nen-tang': { course: 2000000, tutoring: 4125000 },
  'ielts-co-ban': { course: 2000000, tutoring: 4125000 },
  'ielts-trung-cap': { course: 2250000, tutoring: 4500000 }
};

export function courseListPrice(courseSlug, withTutoring = false) {
  return LIST_PRICES[courseSlug]?.[withTutoring ? 'tutoring' : 'course'] || 0;
}
