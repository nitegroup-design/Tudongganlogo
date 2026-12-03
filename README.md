# Tự Gắn Logo

Web gắn logo / watermark / đường kẻ hàng loạt cho cả thư mục ảnh. Chạy 100% trên trình duyệt (ảnh không bị upload).

## Dùng
1. Bấm **Chọn thư mục ảnh** (hoặc kéo-thả thư mục vào trang).
2. Nhập logo → chỉnh vị trí (mặc định góc trái dưới), kích thước, màu, opacity.
3. (Tuỳ chọn) bật Watermark, Đường kẻ ngang.
4. Tick chọn ảnh/thư mục cần xuất → **Xuất vào thư mục** (Chrome/Edge) hoặc **Tải về ZIP**.

Hỗ trợ: JPG, PNG, WebP, GIF, BMP, AVIF, HEIC/HEIF (iPhone), TIFF; RAW/DNG (DJI, Sony, Canon, Nikon…) qua ảnh JPEG xem trước nhúng trong file. File khác (mov, docx…) tự bỏ qua.

## Đưa lên GitHub Pages
```
git init && git add . && git commit -m "init"
git branch -M main
git remote add origin https://github.com/<user>/<repo>.git
git push -u origin main
```
Vào **Settings → Pages → Source: GitHub Actions**. Workflow `.github/workflows/pages.yml` sẽ tự deploy mỗi lần push.
(Hoặc chọn *Deploy from a branch → main / root* nếu không muốn dùng Actions.)
