-- Đóng lỗ hổng: học viên tự ghi đơn với số tiền và mã chuyển khoản tùy ý.
--
-- Quy tắc cũ "users create pending orders" cho mọi tài khoản đã đăng nhập tự
-- insert vào orders. Webhook SePay mở khóa khi tiền về >= orders.amount, nên
-- ai tự tạo đơn 1.000đ rồi chuyển 1.000đ là mở được khóa giá triệu.
--
-- Mọi đơn đều do server tạo (service role, giá lấy từ DB) — không trang nào
-- của học viên insert trực tiếp, nên bỏ quy tắc này không ảnh hưởng mua hàng.
-- Admin vẫn quản lý đơn qua "admins manage all orders".

drop policy if exists "users create pending orders" on public.orders;
drop policy if exists "users manage own orders" on public.orders;
