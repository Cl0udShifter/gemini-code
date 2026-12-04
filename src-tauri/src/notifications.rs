use tauri::AppHandle;

use crate::error::AppError;
#[cfg(not(windows))]
use crate::error::ErrorCode;
#[cfg(not(windows))]
use tauri_plugin_notification::NotificationExt;

/// Registers the application's Windows AppUserModelID in HKCU so unpackaged/NSIS
/// builds can reliably deliver WinRT toast notifications without admin privileges.
#[cfg(windows)]
pub fn ensure_windows_aumid_registered(aumid: &str, display_name: &str) -> Result<(), AppError> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr::{null, null_mut};

    use crate::error::ErrorCode;

    type Hkey = *mut std::ffi::c_void;
    const HKEY_CURRENT_USER: Hkey = 0x8000_0001usize as Hkey;
    const KEY_WRITE: u32 = 0x20006;
    const REG_SZ: u32 = 1;
    const REG_DWORD: u32 = 4;

    #[link(name = "advapi32")]
    extern "system" {
        fn RegCreateKeyExW(
            h_key: Hkey,
            lp_sub_key: *const u16,
            reserved: u32,
            lp_class: *mut u16,
            dw_options: u32,
            sam_desired: u32,
            lp_security_attributes: *const std::ffi::c_void,
            phk_result: *mut Hkey,
            lpdw_disposition: *mut u32,
        ) -> i32;
        fn RegSetValueExW(
            h_key: Hkey,
            lp_value_name: *const u16,
            reserved: u32,
            dw_type: u32,
            lp_data: *const u8,
            cb_data: u32,
        ) -> i32;
        fn RegCloseKey(h_key: Hkey) -> i32;
    }

    #[link(name = "shell32")]
    extern "system" {
        fn SetCurrentProcessExplicitAppUserModelID(app_id: *const u16) -> i32;
    }

    fn to_wide(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(Some(0)).collect()
    }

    let aumid_w = to_wide(aumid);
    let subkey_w = to_wide(&format!(r"Software\Classes\AppUserModelId\{aumid}"));
    let name_val_w = to_wide("DisplayName");
    let display_w = to_wide(display_name);
    let show_val_w = to_wide("ShowInSettings");
    let show_flag: u32 = 1;

    unsafe {
        let _ = SetCurrentProcessExplicitAppUserModelID(aumid_w.as_ptr());

        let mut hkey: Hkey = null_mut();
        let rc = RegCreateKeyExW(
            HKEY_CURRENT_USER,
            subkey_w.as_ptr(),
            0,
            null_mut(),
            0,
            KEY_WRITE,
            null(),
            &mut hkey,
            null_mut(),
        );
        if rc != 0 {
            return Err(AppError::with_details(
                ErrorCode::InvalidInput,
                "Failed to register Windows notification AppUserModelID",
                format!("RegCreateKeyExW error code: {rc}"),
            ));
        }

        let rc_name = RegSetValueExW(
            hkey,
            name_val_w.as_ptr(),
            0,
            REG_SZ,
            display_w.as_ptr() as *const u8,
            (display_w.len() * std::mem::size_of::<u16>()) as u32,
        );
        let rc_show = RegSetValueExW(
            hkey,
            show_val_w.as_ptr(),
            0,
            REG_DWORD,
            &show_flag as *const u32 as *const u8,
            std::mem::size_of::<u32>() as u32,
        );
        RegCloseKey(hkey);

        if rc_name != 0 || rc_show != 0 {
            return Err(AppError::with_details(
                ErrorCode::InvalidInput,
                "Failed to write Windows notification registry values",
                format!("DisplayName={rc_name}, ShowInSettings={rc_show}"),
            ));
        }
    }

    Ok(())
}

#[cfg(not(windows))]
pub fn ensure_windows_aumid_registered(_aumid: &str, _display_name: &str) -> Result<(), AppError> {
    Ok(())
}

pub fn send_desktop_notification(app: &AppHandle, title: &str, body: &str) -> Result<(), AppError> {
    #[cfg(windows)]
    {
        use crate::error::ErrorCode;
        use tauri_winrt_notification::{Duration, Sound, Toast};

        let aumid = app.config().identifier.as_str();
        let display_name = app
            .config()
            .product_name
            .as_deref()
            .unwrap_or("Gemini Code");
        ensure_windows_aumid_registered(aumid, display_name)?;

        Toast::new(aumid)
            .title(title)
            .text1(body)
            .sound(Some(Sound::Default))
            .duration(Duration::Short)
            .show()
            .map_err(|err| {
                AppError::with_details(
                    ErrorCode::InvalidInput,
                    "Failed to display Windows toast notification",
                    err.to_string(),
                )
            })
    }

    #[cfg(not(windows))]
    {
        app.notification()
            .builder()
            .title(title)
            .body(body)
            .show()
            .map_err(|err| {
                AppError::with_details(
                    ErrorCode::InvalidInput,
                    "Failed to display system notification",
                    err.to_string(),
                )
            })
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn registers_windows_aumid_in_hkcu() {
        ensure_windows_aumid_registered("com.cl0udshifter.gemini-code", "Gemini Code")
            .expect("should register AUMID in HKCU without admin privileges");
    }
}
