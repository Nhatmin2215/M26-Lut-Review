# LUT Studio — Project Rules & Constraints

## 1. Tech Stack & Project Map (Chỉ đọc đúng file liên quan)
- Stack: Tauri v2 + Rust (Backend) + React + TypeScript + WebGL (Frontend).
- Backend: `src-tauri/src/lib.rs`, `src-tauri/src/main.rs`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`.
- Cầu nối & State: `src/services/tauriCommands.ts`, `src/types.ts`, `src/App.tsx`.
- Engine LUT & Video: `src/utils/cubeParser.ts`, `src/webgl/LutWebGLRenderer.ts`, `src/webgl/ThumbnailGenerator.ts`, `src/hooks/useWebGLVideoLut.ts`.
- UI: `src/components/LeftSidebar.tsx`, `CenterStage.tsx`, `RightLutSidebar.tsx`, `LutContextMenu.tsx`, `BottomTimeline.tsx`, `src/utils/timeFormat.ts`.
- Ràng buộc tiết kiệm token: CHỈ đọc và chỉnh sửa đúng các file được chỉ định trong prompt, không tự ý quét toàn bộ repo hay refactor code ngoài phạm vi yêu cầu.

## 2. Quy tắc Đa nền tảng (Windows & macOS — Single Codebase)
- Mọi code đặc thù hệ điều hành trong Rust bắt buộc bọc `#[cfg(target_os = "windows")]` hoặc `#[cfg(target_os = "macos")]` (ví dụ cờ `CREATE_NO_WINDOW` chỉ chạy trên Windows).
- Xử lý đường dẫn file:
  - Rust: luôn dùng `std::path::PathBuf::join()`, tuyệt đối không nối chuỗi bằng `\` hoặc `/`.
  - Frontend: dùng `@tauri-apps/api/path` hoặc nhận full path từ Rust.
  - Thư mục tạm (temp): dùng `std::env::temp_dir()` hoặc Tauri `app.path().temp_dir()`, không hardcode đường dẫn ổ đĩa.
- Khi gọi FFmpeg: luôn truyền tham số dạng mảng (`.args([...])`) để an toàn với tên file có khoảng trắng/tiếng Việt; trên macOS có fallback check thêm `/opt/homebrew/bin/ffmpeg` và `/usr/local/bin/ffmpeg`.
- Phím tắt trên UI: luôn kiểm tra cả `e.ctrlKey || e.metaKey` để tương thích Ctrl (Win) và Cmd (Mac).

## 3. Quy tắc Hiệu năng & Render (WebGL / Video / LUT)
- Ưu tiên `video.requestVideoFrameCallback()` (kèm fallback `requestAnimationFrame`) để chỉ upload texture khi có frame mới.
- Parser `.cube` nặng nên xử lý ở Rust và trả binary qua `tauri::ipc::Response` (hạn chế parse JSON mảng lớn qua IPC).
- Cache & Thumbnail: áp dụng giới hạn cache (LRU) và lazy load thumbnail theo vùng nhìn thấy; không tự động render lại toàn bộ thumbnail khi người dùng chỉ bấm Pause.
- Dọn dẹp file trim tạm khi đổi video, khi khởi động hoặc thoát app.

## 4. Nguyên tắc Giao tiếp & Sửa code
- Giữ nguyên logic đang chạy ổn định, không tự ý xóa/đổi tên hàm hoặc thay đổi cấu trúc UI khi chưa được yêu cầu.
- Trả lời ngắn gọn, đi thẳng vào giải pháp; ưu tiên chỉ rõ đoạn code thay đổi thay vì in lại toàn bộ file dài nếu không cần thiết.

## 5. Quy tắc Xác nhận bắt buộc (Approval Gate)
- Trước khi bắt tay vào sửa code hoặc tạo file mới, BẮT BUỘC:
  1. Tóm tắt ngắn gọn các nhiệm vụ cụ thể sẽ làm (và liệt kê tên file sẽ đụng vào).
  2. Hỏi lại người dùng xác nhận có đồng ý thực hiện hay không.
