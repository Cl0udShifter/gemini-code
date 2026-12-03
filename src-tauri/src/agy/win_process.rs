#![cfg(windows)]

use std::ffi::OsStr;
use std::fs::File;
use std::os::windows::ffi::OsStrExt;
use std::os::windows::io::FromRawHandle;
use std::path::Path;
use std::ptr::{null, null_mut};
use std::sync::OnceLock;

use crate::error::{AppError, ErrorCode};

type Handle = *mut std::ffi::c_void;
type Dword = u32;
type Bool = i32;

const INVALID_HANDLE_VALUE: Handle = -1isize as Handle;
const HANDLE_FLAG_INHERIT: Dword = 0x0000_0001;
const STARTF_USESHOWWINDOW: Dword = 0x0000_0001;
const STARTF_USESTDHANDLES: Dword = 0x0000_0100;
const SW_HIDE: u16 = 0;
const CREATE_NO_WINDOW: Dword = 0x0800_0000;
const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS: i32 = 9;
const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE: Dword = 0x0000_2000;

#[repr(C)]
struct SecurityAttributes {
    n_length: Dword,
    lp_security_descriptor: *mut std::ffi::c_void,
    b_inherit_handle: Bool,
}

#[repr(C)]
struct StartupInfoW {
    cb: Dword,
    lp_reserved: *mut u16,
    lp_desktop: *mut u16,
    lp_title: *mut u16,
    dw_x: Dword,
    dw_y: Dword,
    dw_x_size: Dword,
    dw_y_size: Dword,
    dw_x_count_chars: Dword,
    dw_y_count_chars: Dword,
    dw_fill_attribute: Dword,
    dw_flags: Dword,
    w_show_window: u16,
    cb_reserved2: u16,
    lp_reserved2: *mut u8,
    h_std_input: Handle,
    h_std_output: Handle,
    h_std_error: Handle,
}

#[repr(C)]
struct ProcessInformation {
    h_process: Handle,
    h_thread: Handle,
    dw_process_id: Dword,
    dw_thread_id: Dword,
}

#[repr(C)]
struct JobObjectBasicLimitInformation {
    per_process_user_time_limit: i64,
    per_job_user_time_limit: i64,
    limit_flags: Dword,
    minimum_working_set_size: usize,
    maximum_working_set_size: usize,
    active_process_limit: Dword,
    affinity: usize,
    priority_class: Dword,
    scheduling_class: Dword,
}

#[repr(C)]
struct IoCounters {
    read_operation_count: u64,
    write_operation_count: u64,
    other_operation_count: u64,
    read_transfer_count: u64,
    write_transfer_count: u64,
    other_transfer_count: u64,
}

#[repr(C)]
struct JobObjectExtendedLimitInformation {
    basic_limit_information: JobObjectBasicLimitInformation,
    io_info: IoCounters,
    process_memory_limit: usize,
    job_memory_limit: usize,
    peak_process_memory_used: usize,
    peak_job_memory_used: usize,
}

extern "system" {
    fn CreatePipe(
        h_read_pipe: *mut Handle,
        h_write_pipe: *mut Handle,
        lp_pipe_attributes: *const SecurityAttributes,
        n_size: Dword,
    ) -> Bool;
    fn SetHandleInformation(h_object: Handle, dw_mask: Dword, dw_flags: Dword) -> Bool;
    fn CreateProcessW(
        lp_application_name: *const u16,
        lp_command_line: *mut u16,
        lp_process_attributes: *const SecurityAttributes,
        lp_thread_attributes: *const SecurityAttributes,
        b_inherit_handles: Bool,
        dw_creation_flags: Dword,
        lp_environment: *const std::ffi::c_void,
        lp_current_directory: *const u16,
        lp_startup_info: *const StartupInfoW,
        lp_process_information: *mut ProcessInformation,
    ) -> Bool;
    fn CreateJobObjectW(
        lp_job_attributes: *const SecurityAttributes,
        lp_name: *const u16,
    ) -> Handle;
    fn SetInformationJobObject(
        h_job: Handle,
        job_object_information_class: i32,
        lp_job_object_information: *const std::ffi::c_void,
        cb_job_object_information_length: Dword,
    ) -> Bool;
    fn AssignProcessToJobObject(h_job: Handle, h_process: Handle) -> Bool;
    fn TerminateProcess(h_process: Handle, u_exit_code: u32) -> Bool;
    fn CloseHandle(h_object: Handle) -> Bool;
}

struct GlobalJob(usize);

fn global_job_handle() -> Option<Handle> {
    static JOB: OnceLock<Option<GlobalJob>> = OnceLock::new();
    JOB.get_or_init(|| unsafe {
        let h_job = CreateJobObjectW(null(), null());
        if h_job.is_null() || h_job == INVALID_HANDLE_VALUE {
            return None;
        }
        let mut info: JobObjectExtendedLimitInformation = std::mem::zeroed();
        info.basic_limit_information.limit_flags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let ok = SetInformationJobObject(
            h_job,
            JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS,
            &info as *const _ as *const std::ffi::c_void,
            std::mem::size_of::<JobObjectExtendedLimitInformation>() as Dword,
        );
        if ok == 0 {
            CloseHandle(h_job);
            return None;
        }
        Some(GlobalJob(h_job as usize))
    })
    .as_ref()
    .map(|j| j.0 as Handle)
}

pub struct HiddenChildHandle {
    process_handle: usize,
}

impl HiddenChildHandle {
    pub fn kill(&mut self) {
        if self.process_handle != 0 {
            unsafe {
                TerminateProcess(self.process_handle as Handle, 1);
            }
        }
    }
}

impl Drop for HiddenChildHandle {
    fn drop(&mut self) {
        if self.process_handle != 0 {
            unsafe {
                TerminateProcess(self.process_handle as Handle, 1);
                CloseHandle(self.process_handle as Handle);
            }
            self.process_handle = 0;
        }
    }
}

pub struct SpawnedHiddenPipes {
    pub child: HiddenChildHandle,
    pub stdin: tokio::fs::File,
    pub stdout: tokio::fs::File,
    pub stderr: tokio::fs::File,
}

fn to_wide_null(s: &OsStr) -> Vec<u16> {
    s.encode_wide().chain(std::iter::once(0)).collect()
}

fn quote_win_arg(arg: &str) -> String {
    if !arg.is_empty() && !arg.contains([' ', '\t', '"']) {
        return arg.to_string();
    }
    let mut out = String::from("\"");
    let mut backslashes = 0usize;
    for ch in arg.chars() {
        if ch == '\\' {
            backslashes += 1;
        } else if ch == '"' {
            for _ in 0..(backslashes * 2 + 1) {
                out.push('\\');
            }
            out.push('"');
            backslashes = 0;
        } else {
            for _ in 0..backslashes {
                out.push('\\');
            }
            backslashes = 0;
            out.push(ch);
        }
    }
    for _ in 0..(backslashes * 2) {
        out.push('\\');
    }
    out.push('"');
    out
}

fn create_inheritable_pipe(parent_reads: bool) -> Result<(Handle, Handle), AppError> {
    let sa = SecurityAttributes {
        n_length: std::mem::size_of::<SecurityAttributes>() as Dword,
        lp_security_descriptor: null_mut(),
        b_inherit_handle: 1,
    };
    let mut read_h: Handle = null_mut();
    let mut write_h: Handle = null_mut();
    let ok = unsafe { CreatePipe(&mut read_h, &mut write_h, &sa, 0) };
    if ok == 0 {
        return Err(AppError::Io(std::io::Error::last_os_error()));
    }
    let parent_end = if parent_reads { read_h } else { write_h };
    let ok_flag = unsafe { SetHandleInformation(parent_end, HANDLE_FLAG_INHERIT, 0) };
    if ok_flag == 0 {
        unsafe {
            CloseHandle(read_h);
            CloseHandle(write_h);
        }
        return Err(AppError::Io(std::io::Error::last_os_error()));
    }
    Ok((read_h, write_h))
}

/// Spawns `binary` with `CREATE_NO_WINDOW` AND `STARTF_USESHOWWINDOW` (`SW_HIDE`)
/// and attaches it to a `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` Job Object so no console
/// window ever flashes and no orphan processes survive app exit.
pub fn spawn_hidden_acp(
    binary: &Path,
    args: &[&str],
    cwd: &Path,
) -> Result<SpawnedHiddenPipes, AppError> {
    let (stdin_read, stdin_write) = create_inheritable_pipe(false)?;
    let (stdout_read, stdout_write) = match create_inheritable_pipe(true) {
        Ok(p) => p,
        Err(e) => {
            unsafe {
                CloseHandle(stdin_read);
                CloseHandle(stdin_write);
            }
            return Err(e);
        }
    };
    let (stderr_read, stderr_write) = match create_inheritable_pipe(true) {
        Ok(p) => p,
        Err(e) => {
            unsafe {
                CloseHandle(stdin_read);
                CloseHandle(stdin_write);
                CloseHandle(stdout_read);
                CloseHandle(stdout_write);
            }
            return Err(e);
        }
    };

    let mut cmd_line_str = quote_win_arg(&binary.to_string_lossy());
    for arg in args {
        cmd_line_str.push(' ');
        cmd_line_str.push_str(&quote_win_arg(arg));
    }
    let app_w = to_wide_null(binary.as_os_str());
    let mut cmd_w = to_wide_null(OsStr::new(&cmd_line_str));
    let cwd_w = to_wide_null(cwd.as_os_str());

    let mut si: StartupInfoW = unsafe { std::mem::zeroed() };
    si.cb = std::mem::size_of::<StartupInfoW>() as Dword;
    si.dw_flags = STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW;
    si.w_show_window = SW_HIDE;
    si.h_std_input = stdin_read;
    si.h_std_output = stdout_write;
    si.h_std_error = stderr_write;

    let mut pi: ProcessInformation = unsafe { std::mem::zeroed() };

    let ok = unsafe {
        CreateProcessW(
            app_w.as_ptr(),
            cmd_w.as_mut_ptr(),
            null(),
            null(),
            1, // inherit child pipe handles
            CREATE_NO_WINDOW,
            null(),
            cwd_w.as_ptr(),
            &si,
            &mut pi,
        )
    };

    // Close child-side pipe handles in the parent immediately.
    unsafe {
        CloseHandle(stdin_read);
        CloseHandle(stdout_write);
        CloseHandle(stderr_write);
    }

    if ok == 0 {
        let os_err = std::io::Error::last_os_error();
        unsafe {
            CloseHandle(stdin_write);
            CloseHandle(stdout_read);
            CloseHandle(stderr_read);
        }
        return Err(AppError::with_details(
            ErrorCode::AgyProcessCrashed,
            "Failed to spawn hidden agy acp process via CreateProcessW",
            os_err.to_string(),
        ));
    }

    unsafe {
        if let Some(h_job) = global_job_handle() {
            let _ = AssignProcessToJobObject(h_job, pi.h_process);
        }
        CloseHandle(pi.h_thread);
    }

    let stdin_file = unsafe { File::from_raw_handle(stdin_write) };
    let stdout_file = unsafe { File::from_raw_handle(stdout_read) };
    let stderr_file = unsafe { File::from_raw_handle(stderr_read) };

    Ok(SpawnedHiddenPipes {
        child: HiddenChildHandle {
            process_handle: pi.h_process as usize,
        },
        stdin: tokio::fs::File::from_std(stdin_file),
        stdout: tokio::fs::File::from_std(stdout_file),
        stderr: tokio::fs::File::from_std(stderr_file),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncBufReadExt, BufReader};

    #[tokio::test]
    async fn spawns_hidden_process_with_sw_hide_and_job_object() {
        let cmd_exe = Path::new(r"C:\Windows\System32\cmd.exe");
        let cwd = std::env::temp_dir();
        let spawned = spawn_hidden_acp(cmd_exe, &["/C", "echo", "gemini_hidden_ok"], &cwd)
            .expect("spawn hidden cmd");

        let mut lines = BufReader::new(spawned.stdout).lines();
        let first = lines.next_line().await.unwrap().unwrap_or_default();
        assert_eq!(first.trim(), "gemini_hidden_ok");
    }
}
