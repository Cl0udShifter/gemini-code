use std::collections::HashMap;
use std::path::Path;
#[cfg(not(windows))]
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::Value;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
#[cfg(not(windows))]
use tokio::process::{Child, ChildStderr, ChildStdin, ChildStdout};
use tokio::sync::{oneshot, Mutex, RwLock};
use uuid::Uuid;

use crate::agy::protocol::{
    build_cancel_notification, build_elicitation_response, build_initialize_request,
    build_permission_response, build_prompt_request, build_session_fork_request,
    build_session_load_request, build_session_new_request, build_set_config_option_request,
    build_set_effort_request, build_set_mode_request, extract_context_snapshot,
    extract_session_title_from_response, extract_session_title_from_update, extract_token_usage,
    parse_acp_line, parse_available_commands_update, parse_elicitation_request,
    parse_permission_request, translate_session_update, AcpInbound, ChangedFilesTracker,
    ParsedElicitationRequest, ParsedPermissionRequest, ReplayAccumulator,
};
#[cfg(windows)]
use crate::agy::win_process::{spawn_hidden_acp, HiddenChildHandle};
#[cfg(not(windows))]
use crate::agy::hidden_command;
use crate::agy::{classify_stderr, resolve_binary_path};

#[cfg(windows)]
type AcpStdin = tokio::fs::File;
#[cfg(not(windows))]
type AcpStdin = ChildStdin;

#[cfg(windows)]
type AcpStdout = tokio::fs::File;
#[cfg(not(windows))]
type AcpStdout = ChildStdout;

#[cfg(windows)]
type AcpStderr = tokio::fs::File;
#[cfg(not(windows))]
type AcpStderr = ChildStderr;

#[cfg(windows)]
type AcpChild = HiddenChildHandle;
#[cfg(not(windows))]
type AcpChild = Child;
use crate::core::{
    builtin_slash_commands, derive_session_title, merge_slash_commands, now_unix_ms,
    AvailableCommandsEvent, BtwResponse, CoreEvent, EffortLevel, ElicitationAction,
    ElicitationRequest, ExecutionMode, HistoryItem, PermissionDecision, PromptMediaAttachment,
    PromptMention, SessionContextStatus, SessionErrorEvent, SessionFilesChangedEvent,
    SessionHistoryEvent, SessionState, SessionStatus, SessionTitleUpdatedEvent, SlashCommandInfo,
    StderrLineEvent, TokenUsage, TurnCompleteEvent, TurnCompleteStatus, UsageUpdateEvent,
};
use crate::error::{AppError, ErrorCode};
use crate::media;
use crate::mentions;
use crate::storage::AppStore;

pub trait EventSink: Send + Sync {
    fn emit(&self, event: CoreEvent);
}

#[derive(Debug, Clone)]
pub struct StartSessionInput {
    pub workspace_path: String,
    pub conversation_id: Option<String>,
    pub model: Option<String>,
    pub effort: Option<EffortLevel>,
    pub mode: Option<ExecutionMode>,
}

#[derive(Debug, Clone)]
pub struct UpdateSessionOptionsInput {
    pub session_id: String,
    pub model: Option<String>,
    pub effort: Option<EffortLevel>,
    pub mode: Option<ExecutionMode>,
}

type ReplayLoadTarget = (
    Arc<Mutex<ReplayAccumulator>>,
    Arc<Mutex<ChangedFilesTracker>>,
);

/// Persistent hidden `agy acp --stdio` worker shared across sessions in the same workspace.
struct AcpWorker {
    workspace_key: String,
    alive: AtomicBool,
    next_rpc_id: AtomicU64,
    stdin: Mutex<Option<AcpStdin>>,
    child: Mutex<AcpChild>,
    pending_rpcs: Mutex<HashMap<String, oneshot::Sender<Result<Value, AppError>>>>,
    /// Maps ACP `sessionId` -> logical `ActiveSession` so updates and permissions route cleanly.
    sessions_by_acp_id: RwLock<HashMap<String, Arc<ActiveSession>>>,
    /// Captures replayed `session/update` notifications while `session/load` is in flight.
    loading_replays: Mutex<HashMap<String, ReplayLoadTarget>>,
    /// Captures assistant text chunks for ephemeral `/btw` side-question sessions.
    ephemeral_buffers: Mutex<HashMap<String, Arc<Mutex<String>>>>,
}

impl AcpWorker {
    fn is_alive(&self) -> bool {
        self.alive.load(Ordering::Relaxed)
    }

    fn alloc_id(&self) -> u64 {
        self.next_rpc_id.fetch_add(1, Ordering::Relaxed)
    }

    async fn send_json(&self, payload: &Value) -> Result<(), AppError> {
        let mut line = serde_json::to_string(payload).map_err(|err| {
            AppError::with_details(
                ErrorCode::AgyProtocolError,
                "Failed to serialize JSON-RPC frame",
                err.to_string(),
            )
        })?;
        line.push('\n');

        let mut guard = self.stdin.lock().await;
        let stdin = guard.as_mut().ok_or_else(|| {
            AppError::new(
                ErrorCode::AgyProcessCrashed,
                "agy acp stdin is already closed",
            )
        })?;
        stdin.write_all(line.as_bytes()).await?;
        stdin.flush().await?;
        Ok(())
    }

    async fn call_rpc(&self, payload: Value, timeout: Duration) -> Result<Value, AppError> {
        let id_key = payload
            .get("id")
            .map(ToString::to_string)
            .ok_or_else(|| AppError::new(ErrorCode::AgyProtocolError, "RPC missing id"))?;

        let (tx, rx) = oneshot::channel();
        self.pending_rpcs.lock().await.insert(id_key.clone(), tx);

        if let Err(err) = self.send_json(&payload).await {
            self.pending_rpcs.lock().await.remove(&id_key);
            return Err(err);
        }

        match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(res)) => res,
            Ok(Err(_)) => Err(AppError::new(
                ErrorCode::AgyProcessCrashed,
                "agy acp exited before replying to RPC request",
            )),
            Err(_) => {
                self.pending_rpcs.lock().await.remove(&id_key);
                Err(AppError::new(
                    ErrorCode::AgyTimeout,
                    "Timed out waiting for agy acp response",
                ))
            }
        }
    }

    async fn kill(&self) {
        self.alive.store(false, Ordering::Relaxed);
        *self.stdin.lock().await = None;
        #[cfg(windows)]
        {
            self.child.lock().await.kill();
        }
        #[cfg(not(windows))]
        {
            let _ = self.child.lock().await.kill().await;
        }
    }
}

#[derive(Debug, Default, Clone, Copy)]
struct ContextMetrics {
    used_tokens: u64,
    reported_max_tokens: Option<u64>,
    compaction_count: u32,
}

struct ActiveSession {
    session_id: String,
    acp_session_id: String,
    worker: Arc<AcpWorker>,
    state: RwLock<SessionState>,
    context: RwLock<ContextMetrics>,
    history: Arc<Mutex<ReplayAccumulator>>,
    changed_files: Arc<Mutex<ChangedFilesTracker>>,
    available_commands: RwLock<Vec<SlashCommandInfo>>,
    active_turn_id: RwLock<Option<String>>,
    pending_permissions: Mutex<HashMap<String, ParsedPermissionRequest>>,
    pending_elicitations: Mutex<HashMap<String, ParsedElicitationRequest>>,
}

impl ActiveSession {
    async fn snapshot_history(&self) -> Vec<HistoryItem> {
        self.history.lock().await.snapshot()
    }

    async fn snapshot_changed_files(&self) -> SessionFilesChangedEvent {
        self.changed_files.lock().await.snapshot(&self.session_id)
    }

    async fn snapshot_context(&self) -> SessionContextStatus {
        let model = self.state.read().await.model.clone();
        let m = *self.context.read().await;
        SessionContextStatus::compute(
            self.session_id.clone(),
            model.as_deref(),
            m.used_tokens,
            m.reported_max_tokens,
            m.compaction_count,
        )
    }

    async fn update_context_from_value(&self, value: &Value, sink: &dyn EventSink) {
        let Some((used, reported_max)) = extract_context_snapshot(value) else {
            return;
        };
        {
            let mut m = self.context.write().await;
            m.used_tokens = used;
            if let Some(max) = reported_max {
                m.reported_max_tokens = Some(max);
            }
        }
        let status = self.snapshot_context().await;
        sink.emit(CoreEvent::ContextUpdate(status));
    }
}

pub struct SessionManager {
    sink: Arc<dyn EventSink>,
    store: Arc<AppStore>,
    workers: RwLock<HashMap<String, Arc<AcpWorker>>>,
    worker_spawn_lock: Mutex<()>,
    sessions: RwLock<HashMap<String, Arc<ActiveSession>>>,
}

impl SessionManager {
    pub fn new(sink: Arc<dyn EventSink>, store: Arc<AppStore>) -> Self {
        Self {
            sink,
            store,
            workers: RwLock::new(HashMap::new()),
            worker_spawn_lock: Mutex::new(()),
            sessions: RwLock::new(HashMap::new()),
        }
    }

    async fn get_or_spawn_worker(&self, ws_path: &str) -> Result<Arc<AcpWorker>, AppError> {
        let key = normalize_workspace_key(ws_path);
        if let Some(existing) = self.workers.read().await.get(&key).cloned() {
            if existing.is_alive() {
                return Ok(existing);
            }
        }

        let _guard = self.worker_spawn_lock.lock().await;
        if let Some(existing) = self.workers.read().await.get(&key).cloned() {
            if existing.is_alive() {
                return Ok(existing);
            }
        }

        let override_path = self.store.get_agy_binary_override()?;
        let binary = resolve_binary_path(override_path.as_deref()).ok_or_else(|| {
            AppError::new(
                ErrorCode::AgyNotFound,
                "Antigravity CLI (agy) was not found on PATH or at the configured path.",
            )
        })?;

        #[cfg(windows)]
        let (child, stdin, stdout, stderr) = {
            let spawned = spawn_hidden_acp(&binary, &["acp", "--stdio"], Path::new(ws_path))?;
            (spawned.child, spawned.stdin, spawned.stdout, spawned.stderr)
        };

        #[cfg(not(windows))]
        let (child, stdin, stdout, stderr) = {
            let mut cmd = hidden_command(&binary);
            cmd.args(["acp", "--stdio"])
                .current_dir(ws_path)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .kill_on_drop(true);

            let mut child = cmd.spawn().map_err(|err| {
                AppError::with_details(
                    ErrorCode::AgyProcessCrashed,
                    "Failed to spawn hidden agy acp process",
                    err.to_string(),
                )
            })?;

            let stdin = child.stdin.take().ok_or_else(|| {
                AppError::new(ErrorCode::AgyProcessCrashed, "Failed to capture agy stdin")
            })?;
            let stdout = child.stdout.take().ok_or_else(|| {
                AppError::new(ErrorCode::AgyProcessCrashed, "Failed to capture agy stdout")
            })?;
            let stderr = child.stderr.take().ok_or_else(|| {
                AppError::new(ErrorCode::AgyProcessCrashed, "Failed to capture agy stderr")
            })?;
            (child, stdin, stdout, stderr)
        };

        let worker = Arc::new(AcpWorker {
            workspace_key: key.clone(),
            alive: AtomicBool::new(true),
            next_rpc_id: AtomicU64::new(1),
            stdin: Mutex::new(Some(stdin)),
            child: Mutex::new(child),
            pending_rpcs: Mutex::new(HashMap::new()),
            sessions_by_acp_id: RwLock::new(HashMap::new()),
            loading_replays: Mutex::new(HashMap::new()),
            ephemeral_buffers: Mutex::new(HashMap::new()),
        });

        spawn_stdout_reader_with_pipe(
            Arc::clone(&worker),
            stdout,
            Arc::clone(&self.sink),
            Arc::clone(&self.store),
        );
        spawn_stderr_reader(Arc::clone(&worker), stderr, Arc::clone(&self.sink));

        let init_id = worker.alloc_id();
        if let Err(err) = worker
            .call_rpc(build_initialize_request(init_id), Duration::from_secs(15))
            .await
        {
            worker.kill().await;
            return Err(err);
        }

        self.workers.write().await.insert(key, Arc::clone(&worker));
        Ok(worker)
    }

    pub async fn start_session(&self, input: StartSessionInput) -> Result<SessionState, AppError> {
        let ws_path = input.workspace_path.trim();
        if ws_path.is_empty() || !Path::new(ws_path).is_dir() {
            return Err(AppError::with_details(
                ErrorCode::WorkspaceNotFound,
                "Workspace directory does not exist",
                ws_path,
            ));
        }

        let ws_key = normalize_workspace_key(ws_path);

        // Fast path: if the requested conversation is already live on a healthy worker, return immediately.
        if let Some(conv_id) = input
            .conversation_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let existing = {
                let map = self.sessions.read().await;
                map.values()
                    .find(|s| {
                        s.acp_session_id == conv_id
                            && s.worker.workspace_key == ws_key
                            && s.worker.is_alive()
                    })
                    .cloned()
            };
            if let Some(active) = existing {
                let st = active.state.read().await.clone();
                self.sink.emit(CoreEvent::SessionState(st.clone()));
                let history_items = active.snapshot_history().await;
                self.sink.emit(CoreEvent::SessionHistory(SessionHistoryEvent {
                    session_id: st.session_id.clone(),
                    conversation_id: st.conversation_id.clone(),
                    items: history_items,
                }));
                let files_ev = active.snapshot_changed_files().await;
                self.sink.emit(CoreEvent::FilesChanged(files_ev));
                return Ok(st);
            }
        }

        let worker = self.get_or_spawn_worker(ws_path).await?;

        let requested_conv_id = input
            .conversation_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);

        let history = Arc::new(Mutex::new(ReplayAccumulator::new()));
        let changed_files = Arc::new(Mutex::new(ChangedFilesTracker::new()));
        let sess_rpc_id = worker.alloc_id();
        let sess_req = match requested_conv_id.as_deref() {
            Some(conv_id) => {
                worker.loading_replays.lock().await.insert(
                    conv_id.to_string(),
                    (Arc::clone(&history), Arc::clone(&changed_files)),
                );
                build_session_load_request(sess_rpc_id, conv_id, ws_path)
            }
            None => build_session_new_request(sess_rpc_id, ws_path),
        };
        let sess_call = worker.call_rpc(sess_req, Duration::from_secs(20)).await;
        if let Some(ref conv_id) = requested_conv_id {
            worker.loading_replays.lock().await.remove(conv_id);
        }
        let sess_res = sess_call?;
        if requested_conv_id.is_some() {
            history.lock().await.finalize_replay();
        }
        let session_id = Uuid::new_v4().to_string();
        let acp_sid = sess_res
            .get("sessionId")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned)
            .or(requested_conv_id)
            .unwrap_or_else(|| session_id.clone());

        let persisted_usage = self
            .store
            .get_session_usage(&acp_sid)
            .ok()
            .flatten()
            .unwrap_or_default();

        let initial_state = SessionState {
            session_id: session_id.clone(),
            conversation_id: acp_sid.clone(),
            workspace_path: ws_path.to_string(),
            status: SessionStatus::Idle,
            model: input.model.clone(),
            effort: input.effort.unwrap_or_default(),
            mode: input.mode.unwrap_or_default(),
            usage: persisted_usage,
        };

        let active = Arc::new(ActiveSession {
            session_id: session_id.clone(),
            acp_session_id: acp_sid.clone(),
            worker: Arc::clone(&worker),
            state: RwLock::new(initial_state.clone()),
            context: RwLock::new(ContextMetrics::default()),
            history,
            changed_files,
            available_commands: RwLock::new(builtin_slash_commands()),
            active_turn_id: RwLock::new(None),
            pending_permissions: Mutex::new(HashMap::new()),
            pending_elicitations: Mutex::new(HashMap::new()),
        });

        worker
            .sessions_by_acp_id
            .write()
            .await
            .insert(acp_sid.clone(), Arc::clone(&active));
        self.sessions
            .write()
            .await
            .insert(session_id.clone(), Arc::clone(&active));

        // Apply non-default execution mode synchronously so the first prompt never races with mode setup.
        if let Some(mode) = input.mode.filter(|m| *m != ExecutionMode::Default) {
            let id = worker.alloc_id();
            let _ = worker
                .call_rpc(
                    build_set_mode_request(id, &acp_sid, mode),
                    Duration::from_secs(5),
                )
                .await;
        }

        // Apply optional model / effort overrides asynchronously so session creation stays instant.
        let model_override = input.model.clone().filter(|m| !m.trim().is_empty());
        let effort_override = input.effort.filter(|e| *e != EffortLevel::Medium);
        if model_override.is_some() || effort_override.is_some() {
            let worker_bg = Arc::clone(&worker);
            let acp_sid_bg = acp_sid.clone();
            tokio::spawn(async move {
                if let Some(model) = model_override {
                    let id = worker_bg.alloc_id();
                    let _ = worker_bg
                        .call_rpc(
                            build_set_config_option_request(id, &acp_sid_bg, "model", &model),
                            Duration::from_secs(10),
                        )
                        .await;
                }
                if let Some(effort) = effort_override {
                    let id = worker_bg.alloc_id();
                    let _ = worker_bg
                        .call_rpc(
                            build_set_effort_request(id, &acp_sid_bg, effort),
                            Duration::from_secs(10),
                        )
                        .await;
                }
            });
        }

        let ws_id = self.store.find_workspace_id_by_path(ws_path).ok().flatten();
        let _ = self.store.upsert_session_metadata(
            &initial_state.conversation_id,
            ws_id.as_deref(),
            None,
            &initial_state.usage,
        );

        self.sink
            .emit(CoreEvent::SessionState(initial_state.clone()));
        let initial_ctx = active.snapshot_context().await;
        self.sink.emit(CoreEvent::ContextUpdate(initial_ctx));
        let history_items = active.snapshot_history().await;
        let auto_title = extract_session_title_from_response(&sess_res).or_else(|| {
            history_items.iter().find_map(|item| match item {
                HistoryItem::User { text, .. } => derive_session_title(text),
                _ => None,
            })
        });
        if let Some(candidate) = auto_title {
            self.maybe_assign_auto_title(
                &initial_state.session_id,
                &initial_state.conversation_id,
                ws_id.as_deref(),
                &candidate,
            );
        }
        self.sink.emit(CoreEvent::SessionHistory(SessionHistoryEvent {
            session_id: initial_state.session_id.clone(),
            conversation_id: initial_state.conversation_id.clone(),
            items: history_items,
        }));
        let files_ev = active.snapshot_changed_files().await;
        self.sink.emit(CoreEvent::FilesChanged(files_ev));
        Ok(initial_state)
    }

    fn maybe_assign_auto_title(
        &self,
        session_id: &str,
        conversation_id: &str,
        workspace_id: Option<&str>,
        candidate: &str,
    ) {
        if let Ok(Some(saved_title)) =
            self.store
                .set_auto_session_title_if_absent(conversation_id, workspace_id, candidate)
        {
            self.sink
                .emit(CoreEvent::SessionTitleUpdated(SessionTitleUpdatedEvent {
                    session_id: session_id.to_string(),
                    conversation_id: conversation_id.to_string(),
                    title: saved_title,
                    auto_generated: true,
                }));
        }
    }

    pub async fn send_prompt(
        &self,
        session_id: &str,
        text: String,
        attachments: Vec<String>,
        mentions: Vec<PromptMention>,
        media: Vec<PromptMediaAttachment>,
    ) -> Result<(), AppError> {
        if text.trim().is_empty()
            && attachments.is_empty()
            && mentions.is_empty()
            && media.is_empty()
        {
            return Err(AppError::new(
                ErrorCode::InvalidInput,
                "Prompt text cannot be empty",
            ));
        }

        let mut resolved_media = media::resolve_prompt_media(&attachments, &media)?;

        let session = self.get_session(session_id).await?;
        session.history.lock().await.push_user_message(
            text.clone(),
            std::mem::take(&mut resolved_media.history_attachments),
        );

        let ws_path = session.state.read().await.workspace_path.clone();
        let title_candidate = derive_session_title(&text)
            .or_else(|| {
                media
                    .first()
                    .and_then(|m| derive_session_title(&m.name))
            })
            .or_else(|| {
                attachments.first().and_then(|p| {
                    Path::new(p)
                        .file_name()
                        .and_then(|n| n.to_str())
                        .and_then(derive_session_title)
                })
            });
        if let Some(candidate) = title_candidate {
            let ws_id = self.store.find_workspace_id_by_path(&ws_path).ok().flatten();
            self.maybe_assign_auto_title(
                &session.session_id,
                &session.acp_session_id,
                ws_id.as_deref(),
                &candidate,
            );
        }

        let resolved_mentions = mentions::resolve_prompt_mentions(&ws_path, &mentions);

        let turn_id = Uuid::new_v4().to_string();
        *session.active_turn_id.write().await = Some(turn_id.clone());

        {
            let mut st = session.state.write().await;
            st.status = SessionStatus::Running;
            self.sink.emit(CoreEvent::SessionState(st.clone()));
        }

        let rpc_id = session.worker.alloc_id();
        let req = build_prompt_request(
            rpc_id,
            &session.acp_session_id,
            &text,
            &attachments,
            &resolved_mentions.context_blocks,
            &resolved_mentions.resource_links,
            &resolved_media,
        );
        let sink = Arc::clone(&self.sink);
        let store = Arc::clone(&self.store);
        let session_clone = Arc::clone(&session);
        let started_at = Instant::now();

        tokio::spawn(async move {
            let res = session_clone
                .worker
                .call_rpc(req, Duration::from_secs(60 * 30))
                .await;
            let duration_ms = started_at.elapsed().as_millis() as u64;

            let status = match res {
                Ok(val) => {
                    if let Some(usage) = extract_token_usage(&val) {
                        let mut st = session_clone.state.write().await;
                        st.usage.accumulate(&usage);
                        let ws_id = store
                            .find_workspace_id_by_path(&st.workspace_path)
                            .ok()
                            .flatten();
                        let _ = store.upsert_session_metadata(
                            &st.conversation_id,
                            ws_id.as_deref(),
                            None,
                            &st.usage,
                        );
                        let _ = store.record_usage_event(
                            &st.conversation_id,
                            ws_id.as_deref(),
                            st.model.as_deref(),
                            &usage,
                            now_unix_ms(),
                        );
                        sink.emit(CoreEvent::UsageUpdate(UsageUpdateEvent {
                            session_id: session_clone.session_id.clone(),
                            usage: st.usage.clone(),
                        }));
                    }
                    session_clone
                        .update_context_from_value(&val, sink.as_ref())
                        .await;
                    let stop_reason = val
                        .get("stopReason")
                        .and_then(Value::as_str)
                        .unwrap_or("end_turn");
                    if stop_reason == "cancelled" {
                        TurnCompleteStatus::Cancelled
                    } else {
                        TurnCompleteStatus::Success
                    }
                }
                Err(err) => {
                    sink.emit(CoreEvent::SessionError(SessionErrorEvent {
                        session_id: session_clone.session_id.clone(),
                        error: err.to_payload(),
                    }));
                    TurnCompleteStatus::Error
                }
            };

            *session_clone.active_turn_id.write().await = None;
            session_clone.pending_elicitations.lock().await.clear();
            {
                let mut st = session_clone.state.write().await;
                st.status = if status == TurnCompleteStatus::Error {
                    SessionStatus::Error
                } else {
                    SessionStatus::Idle
                };
                sink.emit(CoreEvent::SessionState(st.clone()));
            }
            sink.emit(CoreEvent::TurnComplete(TurnCompleteEvent {
                session_id: session_clone.session_id.clone(),
                turn_id,
                status,
                duration_ms,
            }));
        });

        Ok(())
    }

    pub async fn cancel_turn(&self, session_id: &str) -> Result<(), AppError> {
        let session = self.get_session(session_id).await?;
        session
            .worker
            .send_json(&build_cancel_notification(&session.acp_session_id))
            .await?;

        let session_clone = Arc::clone(&session);
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_secs(3)).await;
            if session_clone.active_turn_id.read().await.is_some()
                && session_clone.worker.sessions_by_acp_id.read().await.len() <= 1
            {
                session_clone.worker.kill().await;
            }
        });

        Ok(())
    }

    pub async fn respond_permission(
        &self,
        session_id: &str,
        request_id: &str,
        decision: PermissionDecision,
    ) -> Result<(), AppError> {
        let session = self.get_session(session_id).await?;
        let pending = session
            .pending_permissions
            .lock()
            .await
            .remove(request_id)
            .ok_or_else(|| {
                AppError::with_details(
                    ErrorCode::InvalidInput,
                    "No pending permission request with that id",
                    request_id,
                )
            })?;

        let response = build_permission_response(
            pending.rpc_id,
            decision,
            pending.allow_option_id.as_deref(),
            pending.deny_option_id.as_deref(),
        );
        session.worker.send_json(&response).await?;

        let mut st = session.state.write().await;
        st.status = SessionStatus::Running;
        self.sink.emit(CoreEvent::SessionState(st.clone()));
        Ok(())
    }

    pub async fn respond_elicitation(
        &self,
        session_id: &str,
        request_id: &str,
        action: ElicitationAction,
        content: Option<serde_json::Map<String, Value>>,
    ) -> Result<(), AppError> {
        let session = self.get_session(session_id).await?;
        let pending = session
            .pending_elicitations
            .lock()
            .await
            .remove(request_id)
            .ok_or_else(|| {
                AppError::with_details(
                    ErrorCode::InvalidInput,
                    "No pending elicitation request with that id",
                    request_id,
                )
            })?;

        let response = build_elicitation_response(pending.rpc_id, action, content);
        session.worker.send_json(&response).await?;

        let has_more_elicitations = !session.pending_elicitations.lock().await.is_empty();
        let has_pending_perms = !session.pending_permissions.lock().await.is_empty();
        let mut st = session.state.write().await;
        st.status = if has_more_elicitations {
            SessionStatus::AwaitingInput
        } else if has_pending_perms {
            SessionStatus::AwaitingPermission
        } else {
            SessionStatus::Running
        };
        self.sink.emit(CoreEvent::SessionState(st.clone()));
        Ok(())
    }

    pub async fn get_pending_elicitations(
        &self,
        session_id: &str,
    ) -> Result<Vec<ElicitationRequest>, AppError> {
        let session = self.get_session(session_id).await?;
        let map = session.pending_elicitations.lock().await;
        Ok(map.values().map(|p| p.request.clone()).collect())
    }

    pub async fn update_session_options(
        &self,
        input: UpdateSessionOptionsInput,
    ) -> Result<SessionState, AppError> {
        let session = self.get_session(&input.session_id).await?;

        if let Some(mode) = input.mode {
            let id = session.worker.alloc_id();
            session
                .worker
                .call_rpc(
                    build_set_mode_request(id, &session.acp_session_id, mode),
                    Duration::from_secs(10),
                )
                .await?;
            session.state.write().await.mode = mode;
        }
        if let Some(ref model) = input.model {
            let id = session.worker.alloc_id();
            session
                .worker
                .call_rpc(
                    build_set_config_option_request(
                        id,
                        &session.acp_session_id,
                        "model",
                        model,
                    ),
                    Duration::from_secs(10),
                )
                .await?;
            session.state.write().await.model = Some(model.clone());
        }
        if let Some(effort) = input.effort {
            let id = session.worker.alloc_id();
            session
                .worker
                .call_rpc(
                    build_set_effort_request(id, &session.acp_session_id, effort),
                    Duration::from_secs(10),
                )
                .await?;
            session.state.write().await.effort = effort;
        }

        let updated = session.state.read().await.clone();
        self.sink.emit(CoreEvent::SessionState(updated.clone()));
        if input.model.is_some() {
            let ctx = session.snapshot_context().await;
            self.sink.emit(CoreEvent::ContextUpdate(ctx));
        }
        Ok(updated)
    }

    pub async fn get_session_context(
        &self,
        session_id: &str,
    ) -> Result<SessionContextStatus, AppError> {
        let session = self.get_session(session_id).await?;
        Ok(session.snapshot_context().await)
    }

    pub async fn get_session_history(
        &self,
        session_id: &str,
    ) -> Result<Vec<HistoryItem>, AppError> {
        let session = self.get_session(session_id).await?;
        Ok(session.snapshot_history().await)
    }

    pub async fn get_session_changed_files(
        &self,
        session_id: &str,
    ) -> Result<SessionFilesChangedEvent, AppError> {
        let session = self.get_session(session_id).await?;
        Ok(session.snapshot_changed_files().await)
    }

    pub async fn list_slash_commands(
        &self,
        session_id: Option<&str>,
    ) -> Result<Vec<SlashCommandInfo>, AppError> {
        if let Some(sid) = session_id.map(str::trim).filter(|s| !s.is_empty()) {
            let session = self.get_session(sid).await?;
            return Ok(session.available_commands.read().await.clone());
        }
        Ok(builtin_slash_commands())
    }

    /// Branches an active conversation into a new ACP session via `session/fork`.
    pub async fn fork_session(
        &self,
        session_id: &str,
        custom_title: Option<String>,
    ) -> Result<SessionState, AppError> {
        let parent = self.get_session(session_id).await?;
        let parent_state = parent.state.read().await.clone();
        let worker = Arc::clone(&parent.worker);

        let rpc_id = worker.alloc_id();
        let fork_res = worker
            .call_rpc(
                build_session_fork_request(
                    rpc_id,
                    &parent.acp_session_id,
                    &parent_state.workspace_path,
                ),
                Duration::from_secs(20),
            )
            .await?;

        let new_session_id = Uuid::new_v4().to_string();
        let new_acp_sid = fork_res
            .get("sessionId")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| new_session_id.clone());

        let new_state = SessionState {
            session_id: new_session_id.clone(),
            conversation_id: new_acp_sid.clone(),
            workspace_path: parent_state.workspace_path.clone(),
            status: SessionStatus::Idle,
            model: parent_state.model.clone(),
            effort: parent_state.effort,
            mode: parent_state.mode,
            usage: TokenUsage::default(),
        };

        let parent_history = parent.snapshot_history().await;
        let parent_commands = parent.available_commands.read().await.clone();

        let forked = Arc::new(ActiveSession {
            session_id: new_session_id.clone(),
            acp_session_id: new_acp_sid.clone(),
            worker: Arc::clone(&worker),
            state: RwLock::new(new_state.clone()),
            context: RwLock::new(ContextMetrics::default()),
            history: Arc::new(Mutex::new(ReplayAccumulator::from_items(parent_history))),
            changed_files: Arc::new(Mutex::new(ChangedFilesTracker::new())),
            available_commands: RwLock::new(parent_commands.clone()),
            active_turn_id: RwLock::new(None),
            pending_permissions: Mutex::new(HashMap::new()),
            pending_elicitations: Mutex::new(HashMap::new()),
        });

        worker
            .sessions_by_acp_id
            .write()
            .await
            .insert(new_acp_sid.clone(), Arc::clone(&forked));
        self.sessions
            .write()
            .await
            .insert(new_session_id.clone(), Arc::clone(&forked));

        let ws_id = self
            .store
            .find_workspace_id_by_path(&new_state.workspace_path)
            .ok()
            .flatten();
        let _ = self.store.upsert_session_metadata(
            &new_state.conversation_id,
            ws_id.as_deref(),
            None,
            &new_state.usage,
        );

        let resolved_title = custom_title
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
            .or_else(|| extract_session_title_from_response(&fork_res))
            .or_else(|| {
                self.store
                    .list_session_metadata(None)
                    .ok()
                    .and_then(|rows| {
                        rows.into_iter()
                            .find(|r| r.conversation_id == parent_state.conversation_id)
                            .map(|r| r.title)
                    })
                    .filter(|t| t != &parent_state.conversation_id)
                    .map(|t| format!("{t} (fork)"))
            });

        if let Some(title) = resolved_title {
            self.maybe_assign_auto_title(
                &new_state.session_id,
                &new_state.conversation_id,
                ws_id.as_deref(),
                &title,
            );
        }

        self.sink.emit(CoreEvent::SessionState(new_state.clone()));
        let ctx = forked.snapshot_context().await;
        self.sink.emit(CoreEvent::ContextUpdate(ctx));
        let history_items = forked.snapshot_history().await;
        self.sink.emit(CoreEvent::SessionHistory(SessionHistoryEvent {
            session_id: new_state.session_id.clone(),
            conversation_id: new_state.conversation_id.clone(),
            items: history_items,
        }));
        let files_ev = forked.snapshot_changed_files().await;
        self.sink.emit(CoreEvent::FilesChanged(files_ev));
        self.sink
            .emit(CoreEvent::AvailableCommands(AvailableCommandsEvent {
                session_id: new_state.session_id.clone(),
                commands: parent_commands,
            }));

        Ok(new_state)
    }

    /// Runs a quick `/btw` side question on an ephemeral ACP session on the same workspace
    /// worker without interrupting the main session's running turn or polluting SQLite history.
    pub async fn ask_btw(
        &self,
        session_id: &str,
        question: String,
    ) -> Result<BtwResponse, AppError> {
        let trimmed_q = question.trim().to_string();
        if trimmed_q.is_empty() {
            return Err(AppError::new(
                ErrorCode::InvalidInput,
                "Side question cannot be empty",
            ));
        }

        let session = self.get_session(session_id).await?;
        let state = session.state.read().await.clone();
        let worker = Arc::clone(&session.worker);
        let history = session.snapshot_history().await;

        let mut recent_lines = Vec::new();
        for item in history.iter().rev().take(6).collect::<Vec<_>>().into_iter().rev() {
            match item {
                HistoryItem::User { text, .. } => recent_lines.push(format!("User: {text}")),
                HistoryItem::Assistant { text } => recent_lines.push(format!("Assistant: {text}")),
                _ => {}
            }
        }
        let context_blocks = if recent_lines.is_empty() {
            vec!["[Side question (/btw): Answer concisely without modifying workspace files.]"
                .to_string()]
        } else {
            let mut snippet = recent_lines.join("\n");
            if snippet.chars().count() > 2500 {
                snippet = snippet.chars().take(2500).collect();
            }
            vec![format!(
                "[Side question (/btw): Answer concisely without modifying workspace files. Recent conversation context:]\n{snippet}"
            )]
        };

        let started_at = Instant::now();
        let new_id = worker.alloc_id();
        let new_res = worker
            .call_rpc(
                build_session_new_request(new_id, &state.workspace_path),
                Duration::from_secs(15),
            )
            .await?;
        let ephemeral_sid = new_res
            .get("sessionId")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned)
            .ok_or_else(|| {
                AppError::new(
                    ErrorCode::AgyProtocolError,
                    "agy acp did not return sessionId for /btw side session",
                )
            })?;

        let buffer = Arc::new(Mutex::new(String::new()));
        worker
            .ephemeral_buffers
            .lock()
            .await
            .insert(ephemeral_sid.clone(), Arc::clone(&buffer));

        if let Some(ref model) = state.model {
            if !model.trim().is_empty() {
                let m_id = worker.alloc_id();
                let _ = worker
                    .call_rpc(
                        build_set_config_option_request(m_id, &ephemeral_sid, "model", model),
                        Duration::from_secs(5),
                    )
                    .await;
            }
        }

        let prompt_id = worker.alloc_id();
        let empty_media = media::ResolvedMediaAttachments::default();
        let prompt_req = build_prompt_request(
            prompt_id,
            &ephemeral_sid,
            &trimmed_q,
            &[],
            &context_blocks,
            &[],
            &empty_media,
        );
        let prompt_res = worker.call_rpc(prompt_req, Duration::from_secs(120)).await;
        worker.ephemeral_buffers.lock().await.remove(&ephemeral_sid);

        let res_val = prompt_res?;
        let answer = buffer.lock().await.trim().to_string();
        let usage = extract_token_usage(&res_val);
        let duration_ms = started_at.elapsed().as_millis() as u64;

        Ok(BtwResponse {
            session_id: session_id.to_string(),
            question: trimmed_q,
            answer,
            duration_ms,
            usage,
        })
    }

    pub async fn list_active_sessions(&self) -> Vec<SessionState> {
        let active: Vec<Arc<ActiveSession>> =
            self.sessions.read().await.values().cloned().collect();
        let mut states = Vec::with_capacity(active.len());
        for session in active {
            if session.worker.is_alive() {
                states.push(session.state.read().await.clone());
            }
        }
        states.sort_by(|a, b| {
            a.workspace_path
                .cmp(&b.workspace_path)
                .then_with(|| a.conversation_id.cmp(&b.conversation_id))
                .then_with(|| a.session_id.cmp(&b.session_id))
        });
        states
    }

    pub async fn compact_session(
        &self,
        session_id: &str,
        instructions: Option<String>,
    ) -> Result<(), AppError> {
        let session = self.get_session(session_id).await?;
        let prompt = match instructions.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(extra) => format!("/compact {extra}"),
            None => "/compact".to_string(),
        };
        self.send_prompt(session_id, prompt, vec![], vec![], vec![]).await?;
        {
            let mut m = session.context.write().await;
            m.compaction_count = m.compaction_count.saturating_add(1);
        }
        let ctx = session.snapshot_context().await;
        self.sink.emit(CoreEvent::ContextUpdate(ctx));
        Ok(())
    }

    pub async fn close_session(&self, session_id: &str) -> Result<(), AppError> {
        let session = self
            .sessions
            .write()
            .await
            .remove(session_id)
            .ok_or_else(|| {
                AppError::with_details(
                    ErrorCode::SessionNotFound,
                    "Session not found",
                    session_id,
                )
            })?;

        session
            .worker
            .sessions_by_acp_id
            .write()
            .await
            .remove(&session.acp_session_id);

        if session.active_turn_id.read().await.is_some() {
            let _ = session
                .worker
                .send_json(&build_cancel_notification(&session.acp_session_id))
                .await;
        }
        Ok(())
    }

    pub async fn close_by_conversation_id(&self, conversation_id: &str) {
        let matching_ids: Vec<String> = {
            let map = self.sessions.read().await;
            map.values()
                .filter(|s| s.acp_session_id == conversation_id)
                .map(|s| s.session_id.clone())
                .collect()
        };
        for sid in matching_ids {
            let _ = self.close_session(&sid).await;
        }
    }

    pub async fn shutdown_all(&self) {
        self.sessions.write().await.clear();
        let workers: Vec<Arc<AcpWorker>> = {
            let mut map = self.workers.write().await;
            map.drain().map(|(_, w)| w).collect()
        };
        for worker in workers {
            worker.kill().await;
        }
    }

    async fn get_session(&self, session_id: &str) -> Result<Arc<ActiveSession>, AppError> {
        self.sessions
            .read()
            .await
            .get(session_id)
            .cloned()
            .ok_or_else(|| {
                AppError::with_details(
                    ErrorCode::SessionNotFound,
                    "Session not found",
                    session_id,
                )
            })
    }
}

fn normalize_workspace_key(path: &str) -> String {
    let canonical = std::fs::canonicalize(path).unwrap_or_else(|_| Path::new(path).to_path_buf());
    let raw = canonical.to_string_lossy().to_string();
    #[cfg(windows)]
    {
        raw.strip_prefix(r"\\?\")
            .unwrap_or(&raw)
            .to_ascii_lowercase()
    }
    #[cfg(not(windows))]
    {
        raw
    }
}

async fn resolve_target_session(
    worker: &AcpWorker,
    params: &Value,
) -> Option<Arc<ActiveSession>> {
    let map = worker.sessions_by_acp_id.read().await;
    if let Some(sid) = params.get("sessionId").and_then(Value::as_str) {
        if let Some(found) = map.get(sid) {
            return Some(Arc::clone(found));
        }
    }
    if map.len() == 1 {
        return map.values().next().cloned();
    }
    None
}

fn spawn_stdout_reader_with_pipe(
    worker: Arc<AcpWorker>,
    stdout: AcpStdout,
    sink: Arc<dyn EventSink>,
    store: Arc<AppStore>,
) {
    tokio::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            match parse_acp_line(trimmed) {
                Ok(AcpInbound::Response { id, result, error }) => {
                    let key = id.to_string();
                    if let Some(tx) = worker.pending_rpcs.lock().await.remove(&key) {
                        if let Some(err_val) = error {
                            let msg = err_val
                                .get("message")
                                .and_then(Value::as_str)
                                .unwrap_or("agy acp returned JSON-RPC error")
                                .to_string();
                            let code = classify_stderr(&msg).unwrap_or(ErrorCode::AgyProtocolError);
                            let _ = tx.send(Err(AppError::with_details(
                                code,
                                msg,
                                err_val.to_string(),
                            )));
                        } else {
                            let _ = tx.send(Ok(result.unwrap_or(Value::Null)));
                        }
                    }
                }
                Ok(AcpInbound::Notification { method, params }) => {
                    if method == "session/update" {
                        // First check ephemeral `/btw` buffers so side questions never leak to main UI streams.
                        let ephemeral_target = {
                            if let Some(sid) = params.get("sessionId").and_then(Value::as_str) {
                                worker.ephemeral_buffers.lock().await.get(sid).cloned()
                            } else {
                                None
                            }
                        };
                        if let Some(buf) = ephemeral_target {
                            if let Some(CoreEvent::TextDelta(td)) =
                                translate_session_update("btw", "btw", &params)
                            {
                                if !td.is_thinking {
                                    buf.lock().await.push_str(&td.delta);
                                }
                            }
                            continue;
                        }

                        let replay_target = {
                            let map = worker.loading_replays.lock().await;
                            if let Some(sid) = params.get("sessionId").and_then(Value::as_str) {
                                map.get(sid).cloned()
                            } else if map.len() == 1 {
                                map.values().next().cloned()
                            } else {
                                None
                            }
                        };
                        if let Some((replay, replay_files)) = replay_target {
                            replay.lock().await.ingest_replay_update(&params);
                            replay_files.lock().await.ingest_update(&params);
                        } else if let Some(session) = resolve_target_session(&worker, &params).await
                        {
                            if let Some(acp_cmds) = parse_available_commands_update(&params) {
                                let merged = merge_slash_commands(&acp_cmds);
                                *session.available_commands.write().await = merged.clone();
                                sink.emit(CoreEvent::AvailableCommands(AvailableCommandsEvent {
                                    session_id: session.session_id.clone(),
                                    commands: merged,
                                }));
                            }
                            session.history.lock().await.ingest_live_update(&params);
                            if session.changed_files.lock().await.ingest_update(&params) {
                                let files_ev = session.snapshot_changed_files().await;
                                sink.emit(CoreEvent::FilesChanged(files_ev));
                            }
                            if let Some(acp_title) = extract_session_title_from_update(&params) {
                                let ws_path = session.state.read().await.workspace_path.clone();
                                let ws_id = store.find_workspace_id_by_path(&ws_path).ok().flatten();
                                if let Ok(Some(saved_title)) = store
                                    .set_auto_session_title_if_absent(
                                        &session.acp_session_id,
                                        ws_id.as_deref(),
                                        &acp_title,
                                    )
                                {
                                    sink.emit(CoreEvent::SessionTitleUpdated(
                                        SessionTitleUpdatedEvent {
                                            session_id: session.session_id.clone(),
                                            conversation_id: session.acp_session_id.clone(),
                                            title: saved_title,
                                            auto_generated: true,
                                        },
                                    ));
                                }
                            }
                            let turn_id = session
                                .active_turn_id
                                .read()
                                .await
                                .clone()
                                .unwrap_or_else(|| "session".to_string());
                            if let Some(ev) =
                                translate_session_update(&session.session_id, &turn_id, &params)
                            {
                                sink.emit(ev);
                            }
                            session
                                .update_context_from_value(&params, sink.as_ref())
                                .await;
                        }
                    }
                }
                Ok(AcpInbound::Request { id, method, params }) => {
                    if method == "session/request_permission" {
                        if let Some(session) = resolve_target_session(&worker, &params).await {
                            let parsed = parse_permission_request(&session.session_id, id, &params);
                            let req_payload = parsed.request.clone();
                            session
                                .pending_permissions
                                .lock()
                                .await
                                .insert(req_payload.request_id.clone(), parsed);

                            {
                                let mut st = session.state.write().await;
                                st.status = SessionStatus::AwaitingPermission;
                                sink.emit(CoreEvent::SessionState(st.clone()));
                            }
                            sink.emit(CoreEvent::PermissionRequest(req_payload));
                        }
                    } else if method == "elicitation/create" {
                        if let Some(session) = resolve_target_session(&worker, &params).await {
                            let parsed =
                                parse_elicitation_request(&session.session_id, id, &params);
                            let req_payload = parsed.request.clone();
                            session
                                .pending_elicitations
                                .lock()
                                .await
                                .insert(req_payload.request_id.clone(), parsed);

                            {
                                let mut st = session.state.write().await;
                                st.status = SessionStatus::AwaitingInput;
                                sink.emit(CoreEvent::SessionState(st.clone()));
                            }
                            sink.emit(CoreEvent::ElicitationRequest(req_payload));
                        }
                    }
                }
                Err(err) => {
                    let sessions: Vec<Arc<ActiveSession>> = worker
                        .sessions_by_acp_id
                        .read()
                        .await
                        .values()
                        .cloned()
                        .collect();
                    for session in sessions {
                        sink.emit(CoreEvent::SessionError(SessionErrorEvent {
                            session_id: session.session_id.clone(),
                            error: err.to_payload(),
                        }));
                    }
                }
            }
        }

        worker.alive.store(false, Ordering::Relaxed);
        let mut pending = worker.pending_rpcs.lock().await;
        for (_, tx) in pending.drain() {
            let _ = tx.send(Err(AppError::new(
                ErrorCode::AgyProcessCrashed,
                "agy acp stdout closed unexpectedly",
            )));
        }
    });
}

fn spawn_stderr_reader(
    worker: Arc<AcpWorker>,
    stderr: AcpStderr,
    sink: Arc<dyn EventSink>,
) {
    tokio::spawn(async move {
        let mut lines = BufReader::new(stderr).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let active_session_id = worker
                .sessions_by_acp_id
                .read()
                .await
                .values()
                .next()
                .map(|s| s.session_id.clone());

            if let Some(code) = classify_stderr(&line) {
                if let Some(ref sid) = active_session_id {
                    sink.emit(CoreEvent::SessionError(SessionErrorEvent {
                        session_id: sid.clone(),
                        error: AppError::with_details(code, "agy reported an error", &line)
                            .to_payload(),
                    }));
                }
            }
            sink.emit(CoreEvent::StderrLine(StderrLineEvent {
                session_id: active_session_id,
                line,
                timestamp: now_unix_ms(),
            }));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    struct NullSink;
    impl EventSink for NullSink {
        fn emit(&self, _event: CoreEvent) {}
    }

    #[tokio::test]
    async fn rejects_missing_workspace_and_unknown_sessions() {
        let store = Arc::new(AppStore::open_in_memory().unwrap());
        let mgr = SessionManager::new(Arc::new(NullSink), store);

        let err = mgr
            .start_session(StartSessionInput {
                workspace_path: "C:\\nonexistent\\gemini-code-404".to_string(),
                conversation_id: None,
                model: None,
                effort: None,
                mode: None,
            })
            .await
            .unwrap_err();
        assert_eq!(err.to_payload().code, ErrorCode::WorkspaceNotFound);

        let err = mgr
            .send_prompt("missing-session", "hello".to_string(), vec![], vec![], vec![])
            .await
            .unwrap_err();
        assert_eq!(err.to_payload().code, ErrorCode::SessionNotFound);

        let err = mgr
            .send_prompt("missing-session", "   ".to_string(), vec![], vec![], vec![])
            .await
            .unwrap_err();
        assert_eq!(err.to_payload().code, ErrorCode::InvalidInput);

        let err = mgr.cancel_turn("missing-session").await.unwrap_err();
        assert_eq!(err.to_payload().code, ErrorCode::SessionNotFound);

        let err = mgr
            .respond_permission("missing-session", "req-1", PermissionDecision::AllowOnce)
            .await
            .unwrap_err();
        assert_eq!(err.to_payload().code, ErrorCode::SessionNotFound);

        let err = mgr.close_session("missing-session").await.unwrap_err();
        assert_eq!(err.to_payload().code, ErrorCode::SessionNotFound);

        let err = mgr.get_session_context("missing-session").await.unwrap_err();
        assert_eq!(err.to_payload().code, ErrorCode::SessionNotFound);

        let err = mgr.get_session_history("missing-session").await.unwrap_err();
        assert_eq!(err.to_payload().code, ErrorCode::SessionNotFound);

        let err = mgr
            .get_session_changed_files("missing-session")
            .await
            .unwrap_err();
        assert_eq!(err.to_payload().code, ErrorCode::SessionNotFound);

        let builtin = mgr.list_slash_commands(None).await.unwrap();
        assert!(builtin.len() >= 10);
        assert!(builtin.iter().any(|c| c.name == "fork"));
        assert!(builtin.iter().any(|c| c.name == "btw"));

        let err = mgr
            .list_slash_commands(Some("missing-session"))
            .await
            .unwrap_err();
        assert_eq!(err.to_payload().code, ErrorCode::SessionNotFound);

        let err = mgr.fork_session("missing-session", None).await.unwrap_err();
        assert_eq!(err.to_payload().code, ErrorCode::SessionNotFound);

        let err = mgr
            .ask_btw("missing-session", "   ".to_string())
            .await
            .unwrap_err();
        assert_eq!(err.to_payload().code, ErrorCode::InvalidInput);

        let err = mgr
            .ask_btw("missing-session", "what does this function do?".to_string())
            .await
            .unwrap_err();
        assert_eq!(err.to_payload().code, ErrorCode::SessionNotFound);

        assert!(mgr.list_active_sessions().await.is_empty());

        let err = mgr
            .compact_session("missing-session", None)
            .await
            .unwrap_err();
        assert_eq!(err.to_payload().code, ErrorCode::SessionNotFound);
    }
}
