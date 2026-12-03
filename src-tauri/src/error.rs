use serde::{Deserialize, Serialize};
use thiserror::Error;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ErrorCode {
    AgyNotFound,
    AgyNotAuthenticated,
    AgyVersionUnsupported,
    AgyProcessCrashed,
    AgyTimeout,
    AgyProtocolError,
    WorkspaceNotFound,
    SessionNotFound,
    TurnAlreadyRunning,
    StorageError,
    InvalidInput,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ErrorPayload {
    pub code: ErrorCode,
    pub message: String,
    pub details: Option<String>,
}

#[derive(Debug, Error)]
pub enum AppError {
    #[error("{message}")]
    Coded {
        code: ErrorCode,
        message: String,
        details: Option<String>,
    },
    #[error("storage error: {0}")]
    Storage(#[from] rusqlite::Error),
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
}

impl AppError {
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self::Coded {
            code,
            message: message.into(),
            details: None,
        }
    }

    pub fn with_details(
        code: ErrorCode,
        message: impl Into<String>,
        details: impl Into<String>,
    ) -> Self {
        Self::Coded {
            code,
            message: message.into(),
            details: Some(details.into()),
        }
    }

    pub fn to_payload(&self) -> ErrorPayload {
        match self {
            Self::Coded {
                code,
                message,
                details,
            } => ErrorPayload {
                code: *code,
                message: message.clone(),
                details: details.clone(),
            },
            Self::Storage(err) => ErrorPayload {
                code: ErrorCode::StorageError,
                message: "Local database operation failed".to_string(),
                details: Some(err.to_string()),
            },
            Self::Io(err) => ErrorPayload {
                code: ErrorCode::AgyProcessCrashed,
                message: "Local process I/O failed".to_string(),
                details: Some(err.to_string()),
            },
        }
    }
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        self.to_payload().serialize(serializer)
    }
}
