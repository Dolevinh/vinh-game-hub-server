# VĨNH GAME HUB — Admin server

Backend Node.js và trang quản trị web để tải APK/ảnh lên Cloudflare R2 và cập nhật danh mục JSON.

## Cần chuẩn bị
1. Tạo Cloudflare R2 bucket và public custom domain HTTPS.
2. Tạo R2 API token chỉ có quyền đọc/ghi Object trong bucket.
3. Sao chép `.env.example` thành `.env`, điền thông tin. Đặt `ADMIN_KEY` dài, khó đoán.
4. Cài Node.js 20+ rồi chạy `npm install` và `npm start`.
5. Deploy lên hosting hỗ trợ Node.js và HTTPS. Không commit hoặc chia sẻ `.env`.
6. Mở URL server để vào trang quản trị.

## Android
Trong `MainActivity.kt`, đặt `CATALOG_URL` thành `https://TEN-MIEN-API/catalog.json`.

## Đăng game
Đăng nhập bằng ADMIN_KEY, điền tên/phiên bản/thể loại/mô tả, chọn APK và ảnh bìa rồi bấm ĐĂNG TẢI GAME. Danh mục được cập nhật ngay; app sẽ đọc danh sách mới khi mở/làm mới.

## API
- GET `/catalog.json`: danh mục công khai.
- POST `/api/admin/check`: xác thực khóa.
- POST `/api/admin/games`: đăng APK và ảnh bìa (multipart).
- DELETE `/api/admin/games/:id`: gỡ game khỏi danh mục; file APK cũ chưa bị xóa.

## Lưu ý
Bộ này là mã nguồn khởi đầu, chưa deploy lên hosting và chưa có thông tin R2 thật. Bắt buộc HTTPS; không nhúng khóa quản trị hoặc khóa R2 vào APK Android. Nên bổ sung rate limit, log quản trị, kiểm tra SHA-256/chữ ký APK, quét file và backup trước khi phát hành. Chỉ phân phối APK mà bạn có quyền chia sẻ.


## Catalog metadata và cập nhật game

`POST /api/admin/complete` hiện yêu cầu `packageName` theo định dạng Android (ví dụ
`com.example.game`) và nhận thêm `versionCode`, `developer`, `changelog`.
Dung lượng APK và trường `size` được lấy từ metadata object trên R2, không lấy
giá trị dung lượng do trình duyệt tự khai báo. Khi đăng lại cùng `id`, máy chủ
giữ thông tin ảnh bìa cũ nếu không tải ảnh mới và đưa phiên bản trước vào
`versionHistory` (tối đa 20 bản ghi).

Ứng dụng Android dùng `packageName` để nhận diện game đã cài. Nếu catalog có
`versionCode` lớn hơn versionCode đang cài, nút hành động trong màn chi tiết
chuyển thành **CẬP NHẬT GAME**; APK mới được cài theo luồng Package Installer
chuẩn của Android. Việc cập nhật chỉ thành công nếu APK mới có cùng package
và chữ ký tương thích với ứng dụng đang cài.

**Lưu ý:** trang quản trị hiện yêu cầu nhập packageName/versionCode. Bản source
này chưa tự giải mã Android BinaryManifest.xml trên máy chủ; hãy lấy package
name/versionCode bằng APK Analyzer hoặc MT Manager trước khi đăng. Không nhập
mã gói phỏng đoán.
