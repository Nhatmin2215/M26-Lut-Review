use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

/// Recursively collects files matching `normalized_exts` up to `max_depth`,
/// skipping hidden directories and macOS AppleDouble (`._*`) metadata files.
fn collect_matching_files(
    dir: &Path,
    normalized_exts: &[String],
    depth: usize,
    max_depth: usize,
    results: &mut Vec<PathBuf>,
) {
    if depth > max_depth {
        return;
    }

    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(_) => return,
    };

    for entry in entries.flatten() {
        let path = entry.path();
        let file_name = match path.file_name().and_then(|n| n.to_str()) {
            Some(name) => name,
            None => continue,
        };

        // Ignore hidden files/folders (.DS_Store, .git, ._AppleDouble, etc.)
        if file_name.starts_with('.') {
            continue;
        }

        // Use cached directory entry metadata instead of extra stat() syscalls per item
        let file_type = match entry.file_type() {
            Ok(ft) => ft,
            Err(_) => continue,
        };

        if file_type.is_dir() {
            collect_matching_files(&path, normalized_exts, depth + 1, max_depth, results);
        } else if file_type.is_file() {
            if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
                let ext_lower = ext.to_ascii_lowercase();
                if normalized_exts.iter().any(|allowed| allowed == &ext_lower) {
                    results.push(path);
                }
            }
        }
    }
}

#[tauri::command]
async fn scan_folder(dir_path: String, extensions: Vec<String>) -> Vec<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = Path::new(&dir_path);
        if !root.exists() || !root.is_dir() {
            return Vec::new();
        }

        let normalized_exts: Vec<String> = extensions
            .into_iter()
            .map(|ext| ext.trim().trim_start_matches('.').to_ascii_lowercase())
            .filter(|ext| !ext.is_empty())
            .collect();

        if normalized_exts.is_empty() {
            return Vec::new();
        }

        let mut matched = Vec::new();
        collect_matching_files(root, &normalized_exts, 0, 4, &mut matched);

        matched.sort_by(|a, b| {
            let a_name = a
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            let b_name = b
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            a_name.cmp(&b_name).then_with(|| a.cmp(b))
        });

        matched
            .into_iter()
            .map(|p| p.to_string_lossy().into_owned())
            .collect()
    })
    .await
    .unwrap_or_default()
}

/// Returns the shared temp directory for LUT Studio preview trims & proxies.
fn temp_preview_dir() -> PathBuf {
    std::env::temp_dir().join("lut_studio_previews")
}

/// Removes all temporary preview files inside `lut_studio_previews` safely.
fn clear_temp_preview_dir() {
    let dir = temp_preview_dir();
    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() {
                let _ = fs::remove_file(path);
            }
        }
    }
}

/// Builds an FFmpeg Command, hiding the console window on Windows.
fn build_ffmpeg_command(ffmpeg_bin: &str) -> Command {
    let mut cmd = Command::new(ffmpeg_bin);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// Resolves the `ffmpeg` executable:
/// 1. Bundled Tauri sidecar placed next to the app executable (zero-setup for end users)
/// 2. System `ffmpeg` in PATH
/// 3. Standard macOS Homebrew/MacPorts directories
fn resolve_ffmpeg_binary() -> Option<String> {
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            #[cfg(target_os = "windows")]
            let sidecar_names = ["ffmpeg.exe", "ffmpeg-x86_64-pc-windows-msvc.exe"];
            #[cfg(not(target_os = "windows"))]
            let sidecar_names = ["ffmpeg"];

            for name in sidecar_names {
                let candidate = exe_dir.join(name);
                if candidate.is_file() {
                    return Some(candidate.to_string_lossy().into_owned());
                }
            }
        }
    }

    if build_ffmpeg_command("ffmpeg")
        .args(["-version"])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
    {
        return Some("ffmpeg".to_string());
    }

    #[cfg(not(target_os = "windows"))]
    {
        let candidates = [
            "/opt/homebrew/bin/ffmpeg",
            "/usr/local/bin/ffmpeg",
            "/opt/local/bin/ffmpeg",
        ];
        for candidate in candidates {
            if Path::new(candidate).is_file() {
                return Some(candidate.to_string());
            }
        }
    }

    None
}

#[derive(serde::Serialize)]
struct FfmpegStatus {
    available: bool,
    path: Option<String>,
}

#[tauri::command]
async fn check_ffmpeg() -> FfmpegStatus {
    tauri::async_runtime::spawn_blocking(|| {
        let resolved = resolve_ffmpeg_binary();
        FfmpegStatus {
            available: resolved.is_some(),
            path: resolved,
        }
    })
    .await
    .unwrap_or(FfmpegStatus {
        available: false,
        path: None,
    })
}

#[tauri::command]
async fn cleanup_temp_previews() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| {
        clear_temp_preview_dir();
    })
    .await
    .map_err(|e| format!("Cleanup task panicked: {}", e))?;
    Ok(())
}

#[tauri::command]
async fn trim_video(
    input_path: String,
    start_sec: f64,
    duration_sec: f64,
    output_path: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let input = Path::new(&input_path);
        if !input.exists() {
            return Err(format!("Source video does not exist: {}", input_path));
        }
        if start_sec < 0.0 {
            return Err("Start time must be >= 0 seconds.".to_string());
        }
        if duration_sec <= 0.05 {
            return Err("Trim duration must be greater than 0.05 seconds.".to_string());
        }

        let ffmpeg_bin = resolve_ffmpeg_binary().ok_or_else(|| {
            "FFmpeg not found. Please install FFmpeg and ensure it is available in PATH.".to_string()
        })?;

        let resolved_output: PathBuf = if output_path.trim().is_empty() {
            let ext = input
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("mp4");
            let preview_dir = temp_preview_dir();
            fs::create_dir_all(&preview_dir)
                .map_err(|e| format!("Failed to create temp directory: {}", e))?;
            let stamp = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0);
            preview_dir.join(format!("trim_preview_{}.{}", stamp, ext))
        } else {
            let p = PathBuf::from(&output_path);
            if let Some(parent) = p.parent() {
                if !parent.as_os_str().is_empty() {
                    fs::create_dir_all(parent)
                        .map_err(|e| format!("Failed to create output directory: {}", e))?;
                }
            }
            p
        };

        let out_str = resolved_output.to_string_lossy().into_owned();
        let start_arg = format!("{:.3}", start_sec);
        let dur_arg = format!("{:.3}", duration_sec);

        let mut args: Vec<String> = vec![
            "-y".to_string(),
            "-ss".to_string(),
            start_arg,
            "-i".to_string(),
            input_path,
            "-t".to_string(),
            dur_arg,
            "-c".to_string(),
            "copy".to_string(),
            "-avoid_negative_ts".to_string(),
            "make_zero".to_string(),
        ];

        let out_ext = resolved_output
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if matches!(out_ext.as_str(), "mp4" | "mov" | "m4v") {
            args.push("-movflags".to_string());
            args.push("+faststart".to_string());
        }
        args.push(out_str.clone());

        let output = build_ffmpeg_command(&ffmpeg_bin)
            .args(&args)
            .output()
            .map_err(|e| {
                format!(
                    "Failed to execute ffmpeg ({}). Ensure ffmpeg is installed. Error: {}",
                    ffmpeg_bin, e
                )
            })?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(format!("ffmpeg trim failed: {}", stderr.trim()));
        }

        Ok(out_str)
    })
    .await
    .map_err(|e| format!("Trim task panicked: {}", e))?
}

#[tauri::command]
async fn convert_preview_proxy(input_path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let input = Path::new(&input_path);
        if !input.exists() {
            return Err(format!("Source video does not exist: {}", input_path));
        }

        let ffmpeg_bin = resolve_ffmpeg_binary().ok_or_else(|| {
            "FFmpeg not found. Please install FFmpeg to convert preview proxies.".to_string()
        })?;

        let preview_dir = temp_preview_dir();
        fs::create_dir_all(&preview_dir)
            .map_err(|e| format!("Failed to create temp directory: {}", e))?;

        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let resolved_output = preview_dir.join(format!("proxy_preview_{}.mp4", stamp));
        let out_str = resolved_output.to_string_lossy().into_owned();

        let args = [
            "-y",
            "-i",
            input_path.as_str(),
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "20",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
            "-avoid_negative_ts",
            "make_zero",
            "-movflags",
            "+faststart",
            out_str.as_str(),
        ];

        let output = build_ffmpeg_command(&ffmpeg_bin)
            .args(args)
            .output()
            .map_err(|e| format!("Failed to execute ffmpeg ({}): {}", ffmpeg_bin, e))?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(format!("ffmpeg proxy conversion failed: {}", stderr.trim()));
        }

        Ok(out_str)
    })
    .await
    .map_err(|e| format!("Proxy conversion task panicked: {}", e))?
}

#[cfg(target_os = "windows")]
fn normalize_windows_shell_path(path: &Path) -> String {
    let canonical = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let raw = canonical.to_string_lossy().replace('/', "\\");
    if let Some(unc) = raw.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{}", unc)
    } else if let Some(stripped) = raw.strip_prefix(r"\\?\") {
        stripped.to_string()
    } else {
        raw
    }
}

#[cfg(target_os = "windows")]
fn reveal_in_explorer_native(win_path: &str) -> Result<(), String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
    use windows::Win32::UI::Shell::{ILCreateFromPathW, ILFree, SHOpenFolderAndSelectItems};

    let wide_path: Vec<u16> = OsStr::new(win_path)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    unsafe {
        let co_hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let should_uninit = co_hr.is_ok();

        let pidl = ILCreateFromPathW(PCWSTR(wide_path.as_ptr()));
        let result = if pidl.is_null() {
            Err("ILCreateFromPathW returned null".to_string())
        } else {
            let hr = SHOpenFolderAndSelectItems(pidl, None, 0);
            ILFree(Some(pidl));
            hr.map_err(|e| format!("SHOpenFolderAndSelectItems failed: {}", e))
        };

        if should_uninit {
            CoUninitialize();
        }
        result
    }
}

#[tauri::command]
fn reveal_in_folder(file_path: String) -> Result<(), String> {
    let path = Path::new(&file_path);
    if !path.exists() {
        return Err(format!("File does not exist: {}", file_path));
    }

    #[cfg(target_os = "macos")]
    {
        let target = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
        let status = Command::new("open")
            .arg("-R")
            .arg(&target)
            .status()
            .map_err(|e| format!("Failed to launch Finder: {}", e))?;

        if !status.success() {
            return Err("Finder exited with a non-zero status.".to_string());
        }
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;

        let win_path = normalize_windows_shell_path(path);
        if reveal_in_explorer_native(&win_path).is_err() {
            Command::new("explorer")
                .raw_arg(format!("/select,\"{}\"", win_path))
                .spawn()
                .map_err(|e| format!("Failed to launch Explorer: {}", e))?;
        }
    }

    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        let target_dir = path.parent().unwrap_or(path);
        Command::new("xdg-open")
            .arg(target_dir)
            .spawn()
            .map_err(|e| format!("Failed to launch file manager: {}", e))?;
    }

    Ok(())
}

#[tauri::command]
fn read_text_file(file_path: String) -> Result<String, String> {
    let path = Path::new(&file_path);
    if !path.exists() || !path.is_file() {
        return Err(format!("LUT file not found: {}", file_path));
    }

    let bytes = fs::read(path).map_err(|e| format!("Failed to read file: {}", e))?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// Parses an Adobe 3D `.cube` LUT file on a worker thread and returns a 4-byte aligned
/// little-endian binary payload via `tauri::ipc::Response` (zero JSON serialization overhead).
///
/// Binary format (all multi-byte numbers little-endian):
/// - [0..4]   magic: b"LUT3"
/// - [4..8]   size: u32
/// - [8..20]  domain_min: [f32; 3]
/// - [20..32] domain_max: [f32; 3]
/// - [32..36] title_len: u32 (UTF-8 byte length)
/// - [36..36 + padded_title_len] UTF-8 title bytes + 0-padding to 4-byte alignment
/// - [36 + padded_title_len..]   RGBA f32 array of length `size^3 * 4`
#[tauri::command]
async fn parse_cube_lut(file_path: String) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = PathBuf::from(&file_path);
        if !path.exists() || !path.is_file() {
            return Err(format!("LUT file not found: {}", file_path));
        }

        let raw_bytes = fs::read(&path).map_err(|e| format!("Failed to read LUT file: {}", e))?;
        let text = String::from_utf8_lossy(&raw_bytes);

        let mut title = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Untitled")
            .to_string();
        let mut size: usize = 0;
        let mut expected_triplets: usize = 0;
        let mut domain_min: [f32; 3] = [0.0, 0.0, 0.0];
        let mut domain_max: [f32; 3] = [1.0, 1.0, 1.0];
        let mut rgba_floats: Vec<f32> = Vec::new();

        for raw_line in text.lines() {
            let line = raw_line.trim().trim_start_matches('\u{feff}');
            if line.is_empty() || line.starts_with('#') {
                continue;
            }

            let first_byte = line.as_bytes()[0];
            let looks_numeric = first_byte.is_ascii_digit()
                || first_byte == b'-'
                || first_byte == b'+'
                || first_byte == b'.';

            if looks_numeric {
                if size == 0 {
                    return Err(
                        "Malformed .cube file: RGB data encountered before LUT_3D_SIZE."
                            .to_string(),
                    );
                }
                if rgba_floats.len() >= expected_triplets * 4 {
                    break;
                }

                let clean = match line.find('#') {
                    Some(idx) => line[..idx].trim(),
                    None => line,
                };
                let mut parts = clean.split_ascii_whitespace();
                if let (Some(rs), Some(gs), Some(bs)) = (parts.next(), parts.next(), parts.next()) {
                    if let (Ok(r), Ok(g), Ok(b)) =
                        (rs.parse::<f32>(), gs.parse::<f32>(), bs.parse::<f32>())
                    {
                        if r.is_finite() && g.is_finite() && b.is_finite() {
                            rgba_floats.push(r);
                            rgba_floats.push(g);
                            rgba_floats.push(b);
                            rgba_floats.push(1.0);
                        }
                    }
                }
                continue;
            }

            // Header directives
            if line.len() >= 5 && line[..5].eq_ignore_ascii_case("TITLE") {
                let rest = line[5..].trim();
                let extracted = if let Some(first_q) = rest.find('"') {
                    let after_q = &rest[first_q + 1..];
                    match after_q.rfind('"') {
                        Some(last_q) => after_q[..last_q].trim(),
                        None => after_q.trim(),
                    }
                } else {
                    let without_comment = match rest.find('#') {
                        Some(idx) => &rest[..idx],
                        None => rest,
                    };
                    without_comment.trim()
                };
                if !extracted.is_empty() {
                    title = extracted.to_string();
                }
                continue;
            }

            let clean = match line.find('#') {
                Some(idx) => line[..idx].trim(),
                None => line,
            };
            if clean.is_empty() {
                continue;
            }

            let mut parts = clean.split_ascii_whitespace();
            let Some(keyword) = parts.next() else {
                continue;
            };

            if keyword.eq_ignore_ascii_case("LUT_1D_SIZE") {
                return Err(
                    "1D .cube LUTs are not supported. Please select a 3D .cube LUT.".to_string(),
                );
            } else if keyword.eq_ignore_ascii_case("LUT_3D_SIZE") {
                let size_str = parts.next().unwrap_or("unknown");
                let parsed_size = size_str
                    .parse::<usize>()
                    .map_err(|_| format!("Invalid LUT_3D_SIZE: {}", size_str))?;
                if !(2..=256).contains(&parsed_size) {
                    return Err(format!("Invalid LUT_3D_SIZE: {}", parsed_size));
                }
                size = parsed_size;
                expected_triplets = size * size * size;
                rgba_floats = Vec::with_capacity(expected_triplets * 4);
            } else if keyword.eq_ignore_ascii_case("DOMAIN_MIN") {
                if let (Some(rs), Some(gs), Some(bs)) = (parts.next(), parts.next(), parts.next()) {
                    if let (Ok(r), Ok(g), Ok(b)) =
                        (rs.parse::<f32>(), gs.parse::<f32>(), bs.parse::<f32>())
                    {
                        if r.is_finite() && g.is_finite() && b.is_finite() {
                            domain_min = [r, g, b];
                        }
                    }
                }
            } else if keyword.eq_ignore_ascii_case("DOMAIN_MAX") {
                if let (Some(rs), Some(gs), Some(bs)) = (parts.next(), parts.next(), parts.next()) {
                    if let (Ok(r), Ok(g), Ok(b)) =
                        (rs.parse::<f32>(), gs.parse::<f32>(), bs.parse::<f32>())
                    {
                        if r.is_finite() && g.is_finite() && b.is_finite() {
                            domain_max = [r, g, b];
                        }
                    }
                }
            } else if keyword.eq_ignore_ascii_case("LUT_3D_INPUT_RANGE") {
                if let (Some(mins), Some(maxs)) = (parts.next(), parts.next()) {
                    if let (Ok(min_v), Ok(max_v)) = (mins.parse::<f32>(), maxs.parse::<f32>()) {
                        if min_v.is_finite() && max_v.is_finite() {
                            domain_min = [min_v, min_v, min_v];
                            domain_max = [max_v, max_v, max_v];
                        }
                    }
                }
            }
        }

        if size == 0 {
            return Err("Missing LUT_3D_SIZE header in .cube file.".to_string());
        }

        let actual_triplets = rgba_floats.len() / 4;
        if actual_triplets < expected_triplets {
            return Err(format!(
                "Incomplete .cube LUT data: expected {} triplets ({}^3), got {}.",
                expected_triplets, size, actual_triplets
            ));
        }

        let title_bytes = title.as_bytes();
        let title_len = title_bytes.len();
        let padded_title_len = (title_len + 3) & !3;
        let header_size = 36 + padded_title_len;
        let payload_bytes_len = rgba_floats.len() * 4;

        let mut buf = Vec::with_capacity(header_size + payload_bytes_len);
        buf.extend_from_slice(b"LUT3");
        buf.extend_from_slice(&(size as u32).to_le_bytes());
        for v in domain_min {
            buf.extend_from_slice(&v.to_le_bytes());
        }
        for v in domain_max {
            buf.extend_from_slice(&v.to_le_bytes());
        }
        buf.extend_from_slice(&(title_len as u32).to_le_bytes());
        buf.extend_from_slice(title_bytes);
        buf.resize(header_size, 0u8);

        for f in rgba_floats {
            buf.extend_from_slice(&f.to_le_bytes());
        }

        Ok(tauri::ipc::Response::new(buf))
    })
    .await
    .map_err(|e| format!("Cube LUT parser panicked: {}", e))?
}

#[cfg(target_os = "windows")]
fn extract_os_video_thumbnail(path: &Path) -> Result<Vec<u8>, String> {
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::SIZE;
    use windows::Win32::Graphics::Gdi::{
        DeleteObject, GetDC, GetDIBits, GetObjectW, ReleaseDC, BITMAP, BITMAPINFO,
        BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HGDIOBJ,
    };
    use windows::Win32::System::Com::{
        CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
    };
    use windows::Win32::UI::Shell::{
        IShellItemImageFactory, SHCreateItemFromParsingName, SIIGBF_BIGGERSIZEOK,
        SIIGBF_THUMBNAILONLY,
    };

    struct ComGuard(bool);
    impl Drop for ComGuard {
        fn drop(&mut self) {
            if self.0 {
                unsafe { CoUninitialize() };
            }
        }
    }

    let win_path = normalize_windows_shell_path(path);
    let wide: Vec<u16> = std::ffi::OsStr::new(&win_path)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    unsafe {
        let hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
        let _com_guard = ComGuard(hr.is_ok());

        let factory: IShellItemImageFactory =
            SHCreateItemFromParsingName(PCWSTR(wide.as_ptr()), None)
                .map_err(|e| format!("SHCreateItemFromParsingName failed: {}", e))?;

        let size = SIZE { cx: 180, cy: 102 };
        let hbitmap = factory
            .GetImage(size, SIIGBF_THUMBNAILONLY | SIIGBF_BIGGERSIZEOK)
            .map_err(|e| format!("No Windows shell thumbnail available: {}", e))?;

        let mut bm = BITMAP::default();
        let obj_res = GetObjectW(
            HGDIOBJ(hbitmap.0),
            std::mem::size_of::<BITMAP>() as i32,
            Some(&mut bm as *mut BITMAP as *mut c_void),
        );
        if obj_res == 0 || bm.bmWidth <= 0 || bm.bmHeight <= 0 {
            let _ = DeleteObject(HGDIOBJ(hbitmap.0));
            return Err("Invalid thumbnail bitmap dimensions.".to_string());
        }

        let width = bm.bmWidth;
        let height = bm.bmHeight;
        let pixel_byte_len = (width as usize) * (height as usize) * 4;
        let mut pixels = vec![0u8; pixel_byte_len];

        let mut bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: height,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                biSizeImage: pixel_byte_len as u32,
                ..Default::default()
            },
            ..Default::default()
        };

        let hdc = GetDC(None);
        let scanlines = GetDIBits(
            hdc,
            hbitmap,
            0,
            height as u32,
            Some(pixels.as_mut_ptr() as *mut c_void),
            &mut bmi,
            DIB_RGB_COLORS,
        );
        ReleaseDC(None, hdc);
        let _ = DeleteObject(HGDIOBJ(hbitmap.0));

        if scanlines == 0 {
            return Err("GetDIBits failed for shell thumbnail.".to_string());
        }

        // Pack into a standard 54-byte 32-bit BMP (zero extra image crates required)
        let file_size = 54u32 + (pixel_byte_len as u32);
        let mut bmp = Vec::with_capacity(file_size as usize);
        bmp.extend_from_slice(b"BM");
        bmp.extend_from_slice(&file_size.to_le_bytes());
        bmp.extend_from_slice(&0u32.to_le_bytes()); // reserved
        bmp.extend_from_slice(&54u32.to_le_bytes()); // pixel data offset
        bmp.extend_from_slice(&40u32.to_le_bytes()); // BITMAPINFOHEADER size
        bmp.extend_from_slice(&width.to_le_bytes());
        bmp.extend_from_slice(&height.to_le_bytes());
        bmp.extend_from_slice(&1u16.to_le_bytes()); // planes
        bmp.extend_from_slice(&32u16.to_le_bytes()); // bpp
        bmp.extend_from_slice(&0u32.to_le_bytes()); // BI_RGB
        bmp.extend_from_slice(&(pixel_byte_len as u32).to_le_bytes());
        bmp.extend_from_slice(&0i32.to_le_bytes());
        bmp.extend_from_slice(&0i32.to_le_bytes());
        bmp.extend_from_slice(&0u32.to_le_bytes());
        bmp.extend_from_slice(&0u32.to_le_bytes());
        bmp.extend_from_slice(&pixels);

        Ok(bmp)
    }
}

#[cfg(target_os = "macos")]
fn extract_os_video_thumbnail(path: &Path) -> Result<Vec<u8>, String> {
    let ql_dir = temp_preview_dir().join("ql_thumbs");
    fs::create_dir_all(&ql_dir)
        .map_err(|e| format!("Failed to create QuickLook temp directory: {}", e))?;

    let out_dir_str = ql_dir.to_string_lossy().into_owned();
    let file_str = path.to_string_lossy().into_owned();

    let output = Command::new("qlmanage")
        .args(["-t", "-s", "180", "-o", &out_dir_str, &file_str])
        .output()
        .map_err(|e| format!("Failed to invoke qlmanage: {}", e))?;

    if !output.status.success() {
        return Err("qlmanage failed to generate thumbnail.".to_string());
    }

    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "Invalid file name".to_string())?;
    let thumb_path = ql_dir.join(format!("{}.png", file_name));
    let bytes = fs::read(&thumb_path)
        .map_err(|e| format!("QuickLook thumbnail not produced: {}", e))?;
    let _ = fs::remove_file(&thumb_path);
    Ok(bytes)
}

#[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
fn extract_os_video_thumbnail(_path: &Path) -> Result<Vec<u8>, String> {
    Err("Native OS video thumbnail extraction is not supported on this platform.".to_string())
}

fn run_ffmpeg_thumb_extract(
    ffmpeg_bin: &str,
    path_str: &str,
    seek_sec: &str,
) -> Result<Vec<u8>, String> {
    let args = [
        "-hide_banner",
        "-loglevel",
        "error",
        "-ss",
        seek_sec,
        "-i",
        path_str,
        "-an",
        "-sn",
        "-dn",
        "-frames:v",
        "1",
        "-vf",
        "scale=180:-2",
        "-f",
        "image2pipe",
        "-vcodec",
        "mjpeg",
        "-q:v",
        "7",
        "pipe:1",
    ];

    let output = build_ffmpeg_command(ffmpeg_bin)
        .args(args)
        .output()
        .map_err(|e| format!("Failed to execute ffmpeg thumbnailer: {}", e))?;

    if output.status.success() && !output.stdout.is_empty() {
        Ok(output.stdout)
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr);
        Err(format!("FFmpeg thumbnail failed: {}", stderr.trim()))
    }
}

fn extract_ffmpeg_video_thumbnail(path: &Path) -> Result<Vec<u8>, String> {
    let ffmpeg_bin =
        resolve_ffmpeg_binary().ok_or_else(|| "FFmpeg binary not found.".to_string())?;
    let path_str = path.to_string_lossy().into_owned();
    // Try fast-seeking to 0.5s first (skips common black intro frame); fall back to 0s for short clips
    run_ffmpeg_thumb_extract(&ffmpeg_bin, &path_str, "0.5")
        .or_else(|_| run_ffmpeg_thumb_extract(&ffmpeg_bin, &path_str, "0"))
}

#[tauri::command]
async fn get_video_thumbnail(file_path: String) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = PathBuf::from(&file_path);
        if !path.exists() || !path.is_file() {
            return Err(format!("Video file not found: {}", file_path));
        }
        let bytes = extract_os_video_thumbnail(&path)
            .or_else(|_| extract_ffmpeg_video_thumbnail(&path))?;
        Ok(tauri::ipc::Response::new(bytes))
    })
    .await
    .map_err(|e| format!("Thumbnail task panicked: {}", e))?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|_app| {
            tauri::async_runtime::spawn_blocking(clear_temp_preview_dir);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            scan_folder,
            trim_video,
            reveal_in_folder,
            read_text_file,
            parse_cube_lut,
            get_video_thumbnail,
            check_ffmpeg,
            cleanup_temp_previews,
            convert_preview_proxy
        ])
        .build(tauri::generate_context!())
        .expect("error while building LUT Studio");

    app.run(|_app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            clear_temp_preview_dir();
        }
    });
}
