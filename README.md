<p align="center">
  <img src="logo/M26%20Lut%20Review%20Logo.png" alt="M26 Lut Review Logo" width="128" />
</p>

<h1 align="center">M26 Lut Review</h1>

<p align="center">
  <strong>Công cụ xem trước 3D LUT (<code>.cube</code>) thời gian thực 60fps bằng WebGL2 dành cho Video Editor</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.1.0--beta-orange" alt="Beta Version" />
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS-blue" alt="Platform" />
  <img src="https://img.shields.io/badge/engine-Tauri%20v2%20%2B%20WebGL2-emerald" alt="Engine" />
</p>

---

> [!WARNING]
> **Thông báo phiên bản Beta (`v0.1.0-beta`)**
>
> **M26 Lut Review** hiện đang ở **phiên bản thử nghiệm (Beta)** và vẫn đang tiếp tục được tối ưu về hiệu năng, độ ổn định cũng như khả năng tương thích codec/GPU. Trong quá trình sử dụng có thể phát sinh lỗi nhỏ hoặc một số định dạng video đặc thù chưa đọc trực tiếp được.
>
> Mọi báo lỗi (bug) hoặc góp ý tính năng đều rất quý giá! Bạn có thể gửi phản hồi trực tiếp tại mục **[GitHub Issues](../../issues)** kèm thông tin:
> - Hệ điều hành đang dùng (Windows 10/11 hoặc macOS).
> - Định dạng video (`.mp4`, `.mov`, `.mkv`, 8-bit/10-bit...) hoặc file `.cube` gặp vấn đề.
> - Mô tả ngắn thao tác gây lỗi (kèm ảnh chụp màn hình nếu có).

---

## 1. Hướng dẫn tải và cài đặt

### Tải bộ cài đặt (Khuyên dùng cho người dùng phổ thông)

1. Truy cập mục **[Releases](../../releases)** ở cột bên phải trang GitHub này.
2. Ở phiên bản mới nhất, tải bộ cài phù hợp với máy tính của bạn:
   - **Windows (khuyên dùng):** Tải file `M26 Lut Review_x.x.x_x64-setup.exe` (hoặc file `.msi`).
   - **macOS:** Tải file `.dmg` (nếu có bản phát hành cho macOS).
3. Mở file vừa tải và làm theo hướng dẫn trên màn hình để cài đặt — **không cần cài thêm bất kỳ công cụ nào khác** (FFmpeg đã được đóng gói sẵn bên trong bộ cài Windows để dùng ngay đầy đủ tính năng *Quick Lossless Trim* và *Convert Preview Proxy*).
   - *Lưu ý trên Windows:* Vì đây là bản Beta chưa ký chứng chỉ thương mại (EV Code Signing), Windows SmartScreen có thể hiện cảnh báo **"Windows protected your PC"**. Bạn chỉ cần bấm **More info** → **Run anyway** để tiếp tục cài đặt.
4. **Tự động cập nhật:** Khi có phiên bản mới, ứng dụng sẽ tự động hiển thị thông báo ngay lúc bạn mở app để cập nhật nhanh chỉ với 1 click.

---

## 2. Hướng dẫn sử dụng & Thao tác trên app

### Bước 1: Nạp Video và Thư mục LUT
- **Video Folder (Cột trái trên):** Bấm **Browse** để chọn thư mục chứa video (`.mp4`, `.mov`, `.mkv`).
  - Có nút chuyển nhanh giữa chế độ **Danh sách (List)** hiển thị tên file và **Lưới (Grid)** hiển thị thumbnail video.
- **DeLog LUT Folder (Cột trái dưới):** Bấm **Browse** để chọn thư mục chứa các LUT chuyển không gian màu (S-Log3, C-Log, V-Log, D-Log → Rec.709).
- **Color LUT Gallery (Cột phải):** Bấm **Browse** ngay trên thanh tiêu đề để chọn thư mục chứa file `.cube` LUT màu sáng tạo.
  - Hỗ trợ **Kéo – Thả (Drag & Drop)** trực tiếp file video, file `.cube` hoặc cả thư mục vào cửa sổ ứng dụng.

### Bước 2: Thử màu & Chồng nhiều Layer LUT trên Timeline
- Click vào một LUT trong **Color LUT Gallery** (cột phải) để áp dụng ngay lên video ở tốc độ 60fps.
- **Chồng nhiều LUT màu:** Mặc định Timeline có sẵn 1 layer LUT màu (`L1`). Nếu muốn chồng thêm LUT khác (tối đa **4 layer** `L1 → L4`), bấm nút **`+ Add LUT Layer`** ở thanh Timeline phía dưới:
  - Click vào hàng layer (`L1`, `L2`...) để chọn làm **Target Layer**, sau đó chọn LUT ở cột phải để gắn vào layer đó.
  - Mỗi layer có thanh kéo **Intensity (0–100%)**, nút **Mắt (Bật/Tắt tạm thời)** và nút **Xóa** riêng biệt.
- **Đảo thứ tự Pipeline:** Bấm nút **`Order: Creative → DeLog (Log)`** / **`Order: DeLog → Creative (Rec.709)`** trên Timeline tùy theo bộ LUT màu của bạn thiết kế cho không gian màu Log hay Rec.709.
- **Đánh dấu Yêu thích (★):** Bấm biểu tượng ngôi sao trên từng LUT (hoặc bấm `Ctrl/Cmd + D`) để lưu vào danh sách yêu thích, và bấm nút `★` cạnh ô tìm kiếm để lọc nhanh.

### Bước 3: So sánh, Chỉnh màu cơ bản & Phân tích màu ám
- **So sánh Before / After:**
  - Chọn chế độ **`Split: Raw | Grade`** hoặc **`DeLog | Grade`** ở góc trên khung xem video, sau đó kéo thanh chia dọc để đối chiếu trực tiếp.
  - Hoặc **nhấn giữ phím `B` / `\`** để xem nhanh video gốc (Raw Bypass).
- **Chỉnh nhanh Pre-LUT (GPU):** Dùng thanh **Pre-LUT** ngay dưới trình phát để tinh chỉnh `Exp` (phơi sáng), `Cont` (tương phản), `Temp`, `Tint`, `Sat` trước khi đi qua LUT (double-click thanh kéo để reset từng mục, hoặc bấm **Reset**).
- **Phân tích màu ám 3 vùng (`Analyze Cast`):**
  - Cơ chế hoạt động **độc lập theo yêu cầu** (không chạy nền). Khi cần kiểm tra màu ám, bấm nút **`Analyze Cast`** ở góc trên khung xem.
  - Công cụ sẽ phân tích frame hiện tại (chọn được nguồn **Graded** hoặc **Raw**) theo 3 vùng **Shadows (Vùng tối)**, **Midtones (Trung tính)** và **Highlights (Vùng sáng)**, hiển thị hướng ám màu, mức độ lệch và gợi ý nút **Auto Balance Pre-LUT**.

### Bước 4: Cắt đoạn Loop nhanh & Xử lý video lỗi Codec
- **Quick Lossless Trim:** Nhập thời gian `Start (s)` / `End (s)` (hoặc bấm `In` / `Out` theo vị trí playhead) → bấm **Trim & Preview** để cắt 1 đoạn ngắn lặp lại siêu mượt bằng FFmpeg mà không giảm chất lượng.
- **Convert Preview Proxy:** Nếu video gốc dùng codec nặng WebView không phát được (ví dụ ProRes, 10-bit 4:2:2...), màn hình sẽ hiện nút **Convert Preview Proxy** để chuyển nhanh sang bản H.264 nhẹ phục vụ xem màu.
- **Mở thư mục chứa file:** Click chuột phải vào bất kỳ Video hoặc LUT nào → chọn **Reveal in Folder** để mở và bôi đen chính xác file đó trong Explorer / Finder.

---

## 3. Bảng phím tắt

| Phím tắt | Chức năng |
| --- | --- |
| `Space` | Phát / Tạm dừng video (Play / Pause) |
| `↑` / `↓` | Chuyển nhanh qua lại giữa các Color LUT trên layer đang chọn |
| Giữ `B` hoặc `\` | Tạm tắt toàn bộ LUT & chỉnh màu để xem hình gốc (Raw Bypass) |
| `Ctrl + D` (Win) / `Cmd + D` (macOS) | Đánh dấu / Bỏ đánh dấu Yêu thích (`★`) cho LUT đang chọn |
| `Click chuột phải` lên file | Mở menu → **Reveal in Folder** |
| `Double-click` thanh trượt / thanh Split | Đặt lại giá trị mặc định |

---

## 4. Build từ mã nguồn (Dành cho lập trình viên)

**Yêu cầu:** Node.js v18+, Rust (`rustup`), và Microsoft C++ Build Tools (Windows) hoặc Xcode Command Line Tools (macOS).

```bash
# Cài đặt dependencies
npm install

# Chạy chế độ phát triển (Dev)
npm run tauri dev

# Đóng gói bản Release (.exe / .msi / .dmg)
npm run tauri build
```

---

## Góp ý & Báo lỗi (Feedback)

Nếu bạn gặp lỗi trong quá trình trải nghiệm phiên bản Beta hoặc có ý tưởng nâng cấp cho **M26 Lut Review**, hãy tạo một issue mới tại **[GitHub Issues](../../issues)**. Cảm ơn bạn đã dùng thử!
