// Mô tả dùng khi khóa chưa được nhập mô tả ở trang quản trị. Nhập mô tả ở đó thì
// bản nhập được ưu tiên. Nội dung viết theo danh sách chủ đề thật của từng khóa.
const DEFAULT_DESCRIPTIONS = {
  'hsk-2':
    'Khóa HSK 2 dành cho người đã học xong HSK 1: mở rộng mẫu câu giao tiếp hằng ngày như nói về thời tiết, hỏi đường, mua sắm, sở thích, so sánh và kể lại việc đã làm.',
  'hsk-3':
    'Khóa HSK 3 giúp bạn nói câu dài và tự nhiên hơn: miêu tả người và đồ vật, so sánh, lựa chọn, kể việc đã xảy ra qua các tình huống quen thuộc như sức khỏe, ăn uống, mua sắm.',
  'hsk-4':
    'Khóa HSK 4 học theo chủ đề đời sống: gia đình, bạn bè, tình yêu, lễ tết, du lịch, mua hàng, nghề nghiệp, thói quen và thái độ sống.'
};

const PLACEHOLDER = 'Khóa học được giảng viên tạo.';

export function courseDescription(slug, description) {
  const text = String(description || '').trim();
  if (text && text !== PLACEHOLDER) return text;
  return DEFAULT_DESCRIPTIONS[slug] || text;
}
