//! Webhook catcher & mock server: a local endpoint that records whatever it receives and answers
//! with the responses you configure. It only ever listens on the loopback interface.

use crate::storage::{CatcherConfig, MockRule};
use axum::body::{to_bytes, Body};
use axum::extract::{Request, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::response::Response;
use axum::Router;
use chrono::Utc;
use serde::Serialize;
use std::collections::VecDeque;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;
use tokio::sync::oneshot;
use uuid::Uuid;

const MAX_CAPTURED: usize = 200;
const MAX_BODY: usize = 10 * 1024 * 1024;
const MAX_STORED_BODY: usize = 256 * 1024;
const MAX_DELAY_MS: u64 = 60_000;

#[derive(Debug, Clone, Serialize)]
pub struct CapturedRequest {
    pub id: String,
    pub timestamp_ms: i64,
    pub method: String,
    pub path: String,
    pub query: String,
    pub headers: Vec<(String, String)>,
    pub body: String,
    pub body_size: usize,
    /// The body shown is only the first part, or could not be represented as text.
    pub body_truncated: bool,
    pub body_binary: bool,
    pub status: u16,
    /// Path of the mock rule that answered, if any.
    pub matched_rule: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CatcherStatus {
    pub running: bool,
    pub port: u16,
    pub config: CatcherConfig,
    pub requests: Vec<CapturedRequest>, // newest first
}

#[derive(Default)]
struct Inner {
    config: CatcherConfig,
    requests: VecDeque<CapturedRequest>,
    server: Option<Server>,
}

struct Server {
    port: u16,
    stop: oneshot::Sender<()>,
    handle: tokio::task::JoinHandle<()>,
}

#[derive(Clone, Default)]
pub struct CatcherManager {
    inner: Arc<Mutex<Inner>>,
}

impl CatcherManager {
    pub fn new(config: CatcherConfig) -> Self {
        let mgr = Self::default();
        mgr.lock().config = config;
        mgr
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn status(&self) -> CatcherStatus {
        let inner = self.lock();
        CatcherStatus {
            running: inner.server.is_some(),
            port: inner.server.as_ref().map_or(inner.config.port, |s| s.port),
            config: inner.config.clone(),
            requests: inner.requests.iter().cloned().collect(),
        }
    }

    /// Rules and CORS apply immediately, even while the server is running; the port on next start.
    pub fn set_config(&self, config: CatcherConfig) {
        self.lock().config = config;
    }

    pub fn clear(&self) {
        self.lock().requests.clear();
    }

    pub async fn start(&self) -> Result<u16, String> {
        self.stop().await;
        let wanted = self.lock().config.port;
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", wanted))
            .await
            .map_err(|e| format!("Impossibile usare la porta {wanted}: {e}"))?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let (stop, stopped) = oneshot::channel::<()>();
        let app = Router::new().fallback(handle).with_state(self.clone());
        let handle = tokio::spawn(async move {
            tokio::select! {
                _ = async { axum::serve(listener, app).await } => {}
                _ = stopped => {}
            }
        });
        self.lock().server = Some(Server { port, stop, handle });
        Ok(port)
    }

    pub async fn stop(&self) {
        let server = self.lock().server.take();
        if let Some(s) = server {
            let _ = s.stop.send(());
            let _ = s.handle.await; // the port is free again once this returns
        }
    }
}

fn find_rule<'a>(rules: &'a [MockRule], method: &str, path: &str) -> Option<&'a MockRule> {
    rules.iter().find(|r| {
        let path_ok = match r.path.trim().strip_suffix('*') {
            Some(prefix) => path.starts_with(prefix),
            None => r.path.trim() == path,
        };
        r.enabled && path_ok && (r.method == "ANY" || r.method.eq_ignore_ascii_case(method))
    })
}

async fn handle(State(mgr): State<CatcherManager>, req: Request) -> Response {
    let (parts, body) = req.into_parts();
    let method = parts.method.as_str().to_string();
    let path = parts.uri.path().to_string();
    let body = to_bytes(body, MAX_BODY).await;

    let config = mgr.lock().config.clone();
    let rule = find_rule(&config.rules, &method, &path).cloned();
    let preflight = config.cors
        && parts.method == Method::OPTIONS
        && parts.headers.contains_key(header::ACCESS_CONTROL_REQUEST_METHOD);

    let (status, content_type, reply) = match (&body, &rule) {
        (Err(_), _) => (
            StatusCode::PAYLOAD_TOO_LARGE,
            "application/json".to_string(),
            r#"{"error":"body oltre 10 MB"}"#.to_string(),
        ),
        _ if preflight => (StatusCode::NO_CONTENT, String::new(), String::new()),
        (_, Some(r)) => (
            StatusCode::from_u16(r.status).unwrap_or(StatusCode::OK),
            r.content_type.clone(),
            r.body.clone(),
        ),
        _ => (StatusCode::OK, "application/json".to_string(), r#"{"ok":true}"#.to_string()),
    };

    let bytes = body.unwrap_or_default();
    let shown = &bytes[..bytes.len().min(MAX_STORED_BODY)];
    // A cut in the middle of a multi-byte character does not make a text body "binary".
    let is_text = match std::str::from_utf8(shown) {
        Ok(_) => true,
        Err(e) => bytes.len() > shown.len() && e.error_len().is_none(),
    };
    let captured = CapturedRequest {
        id: Uuid::new_v4().to_string(),
        timestamp_ms: Utc::now().timestamp_millis(),
        method,
        path,
        query: parts.uri.query().unwrap_or("").to_string(),
        headers: parts
            .headers
            .iter()
            .map(|(k, v)| (k.to_string(), String::from_utf8_lossy(v.as_bytes()).into_owned()))
            .collect(),
        body: if is_text { String::from_utf8_lossy(shown).into_owned() } else { String::new() },
        body_size: bytes.len(),
        body_truncated: bytes.len() > shown.len(),
        body_binary: !is_text,
        status: status.as_u16(),
        matched_rule: rule.as_ref().filter(|_| !preflight).map(|r| r.path.clone()),
    };
    {
        let mut inner = mgr.lock();
        inner.requests.push_front(captured);
        inner.requests.truncate(MAX_CAPTURED);
    }

    if let Some(r) = rule.filter(|r| r.delay_ms > 0 && !preflight) {
        tokio::time::sleep(Duration::from_millis(r.delay_ms.min(MAX_DELAY_MS))).await;
    }

    let mut res = Response::new(Body::from(reply));
    *res.status_mut() = status;
    if let Some(v) = HeaderValue::from_str(&content_type).ok().filter(|v| !v.is_empty()) {
        res.headers_mut().insert(header::CONTENT_TYPE, v);
    }
    if config.cors {
        add_cors(res.headers_mut(), &parts.headers);
    }
    res
}

fn add_cors(out: &mut HeaderMap, request: &HeaderMap) {
    let any = HeaderValue::from_static("*");
    out.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, any.clone());
    let requested = |name| request.get(name).cloned().unwrap_or_else(|| any.clone());
    out.insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        requested(header::ACCESS_CONTROL_REQUEST_METHOD),
    );
    out.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        requested(header::ACCESS_CONTROL_REQUEST_HEADERS),
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rule(method: &str, path: &str, status: u16, body: &str) -> MockRule {
        MockRule {
            id: path.into(),
            enabled: true,
            method: method.into(),
            path: path.into(),
            status,
            content_type: "application/json".into(),
            body: body.into(),
            delay_ms: 0,
        }
    }

    #[tokio::test]
    async fn captures_requests_and_answers_with_mock_rules() {
        let mgr = CatcherManager::new(CatcherConfig {
            port: 0,
            cors: true,
            rules: vec![rule("POST", "/pay", 402, r#"{"error":"card"}"#), rule("ANY", "/v1/*", 200, "[]")],
        });
        let port = mgr.start().await.unwrap();
        let base = format!("http://127.0.0.1:{port}");
        let http = reqwest::Client::builder().no_proxy().build().unwrap();

        let r = http
            .post(format!("{base}/pay?try=1"))
            .header("X-Signature", "abc")
            .body(r#"{"id":"perché"}"#)
            .send()
            .await
            .unwrap();
        assert_eq!(r.status(), 402);
        assert_eq!(r.headers()["access-control-allow-origin"], "*");
        assert_eq!(r.text().await.unwrap(), r#"{"error":"card"}"#);
        assert_eq!(http.get(format!("{base}/v1/users")).send().await.unwrap().text().await.unwrap(), "[]");
        let other = http.get(format!("{base}/pay")).send().await.unwrap();
        assert_eq!(other.text().await.unwrap(), r#"{"ok":true}"#);
        http.put(format!("{base}/bin")).body(vec![0xff, 0x00]).send().await.unwrap();

        let st = mgr.status();
        assert!(st.running);
        assert_eq!(st.requests.len(), 4);
        assert!(st.requests[0].body_binary && st.requests[0].body_size == 2);
        assert_eq!(st.requests[1].matched_rule, None);
        assert_eq!(st.requests[2].matched_rule.as_deref(), Some("/v1/*"));
        let first = &st.requests[3];
        assert_eq!((first.path.as_str(), first.query.as_str()), ("/pay", "try=1"));
        assert_eq!(first.body, r#"{"id":"perché"}"#);
        assert!(first.headers.iter().any(|(k, v)| k == "x-signature" && v == "abc"));

        mgr.stop().await;
        assert!(!mgr.status().running);
        assert!(http.get(&base).send().await.is_err());
    }
}
