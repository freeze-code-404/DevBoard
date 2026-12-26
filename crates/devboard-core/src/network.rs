use crate::storage::{HttpHistoryEntry, KeyValuePair, SavedHttpRequest, Storage};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::net::TcpStream;
use tokio_rustls::rustls::{pki_types::ServerName, ClientConfig, RootCertStore};
use tokio_rustls::TlsConnector;
use uuid::Uuid;
use x509_parser::prelude::*;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HttpResponseResult {
    pub status: u16,
    pub status_text: String,
    pub duration_ms: u64,
    pub size_bytes: usize,
    pub headers: HashMap<String, String>,
    pub body: String,
    pub content_type: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TcpCheckResult {
    pub host: String,
    pub port: u16,
    pub open: bool,
    pub latency_ms: u64,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DnsLookupResult {
    pub host: String,
    pub addresses: Vec<String>,
    pub duration_ms: u64,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TlsCertResult {
    pub host: String,
    pub port: u16,
    pub valid: bool,
    pub subject: String,
    pub issuer: String,
    pub valid_from: String,
    pub valid_until: String,
    pub days_remaining: i64,
    pub is_expired: bool,
    pub sans: Vec<String>,
    pub error: Option<String>,
}

pub async fn send_http_request(
    storage: &Storage,
    req: SavedHttpRequest,
) -> HttpResponseResult {
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .danger_accept_invalid_certs(false)
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            return HttpResponseResult {
                status: 0,
                status_text: "Client Error".into(),
                duration_ms: 0,
                size_bytes: 0,
                headers: HashMap::new(),
                body: String::new(),
                content_type: String::new(),
                error: Some(e.to_string()),
            };
        }
    };

    let method = reqwest::Method::from_bytes(req.method.to_uppercase().as_bytes())
        .unwrap_or(reqwest::Method::GET);

    let mut url = match reqwest::Url::parse(req.url.trim()) {
        Ok(u) => u,
        Err(e) => {
            return HttpResponseResult {
                status: 0,
                status_text: "Invalid URL".into(),
                duration_ms: 0,
                size_bytes: 0,
                headers: HashMap::new(),
                body: String::new(),
                content_type: String::new(),
                error: Some(format!("URL non valido: {e}")),
            };
        }
    };

    {
        let mut qp = url.query_pairs_mut();
        for p in &req.params {
            if p.enabled && !p.key.trim().is_empty() {
                qp.append_pair(p.key.trim(), &p.value);
            }
        }
    }

    let mut builder = client.request(method, url.clone());
    for KeyValuePair { key, value, enabled } in &req.headers {
        if *enabled && !key.trim().is_empty() {
            builder = builder.header(key.trim(), value.as_str());
        }
    }

    match req.auth_type.as_str() {
        "bearer" if !req.auth_token.trim().is_empty() => {
            builder = builder.bearer_auth(req.auth_token.trim());
        }
        "basic" if !req.auth_user.is_empty() => {
            builder = builder.basic_auth(&req.auth_user, Some(&req.auth_pass));
        }
        _ => {}
    }

    if !req.body.is_empty() && !matches!(req.method.to_uppercase().as_str(), "GET" | "HEAD") {
        builder = builder.body(req.body.clone());
    }

    let start = Instant::now();
    let result = match builder.send().await {
        Ok(resp) => {
            let duration_ms = start.elapsed().as_millis() as u64;
            let status = resp.status();
            let mut headers = HashMap::new();
            for (k, v) in resp.headers() {
                headers.insert(k.to_string(), v.to_str().unwrap_or("").to_string());
            }
            let content_type = headers.get("content-type").cloned().unwrap_or_default();
            let bytes = resp.bytes().await.unwrap_or_default();
            let size_bytes = bytes.len();
            let body = String::from_utf8_lossy(&bytes).to_string();

            HttpResponseResult {
                status: status.as_u16(),
                status_text: status.canonical_reason().unwrap_or("").to_string(),
                duration_ms,
                size_bytes,
                headers,
                body,
                content_type,
                error: None,
            }
        }
        Err(e) => HttpResponseResult {
            status: 0,
            status_text: "Request Failed".into(),
            duration_ms: start.elapsed().as_millis() as u64,
            size_bytes: 0,
            headers: HashMap::new(),
            body: String::new(),
            content_type: String::new(),
            error: Some(e.to_string()),
        },
    };

    let mut store = storage.load_http_store();
    store.history.insert(
        0,
        HttpHistoryEntry {
            id: Uuid::new_v4().to_string(),
            method: req.method.to_uppercase(),
            url: req.url.clone(),
            status: result.status,
            duration_ms: result.duration_ms,
            size_bytes: result.size_bytes,
            timestamp: Utc::now().timestamp(),
            request: req,
        },
    );
    store.history.truncate(50);
    let _ = storage.save_http_store(&store);

    result
}

pub async fn tcp_port_check(host: &str, port: u16, timeout_ms: u64) -> TcpCheckResult {
    let target = format!("{}:{port}", host.trim());
    let start = Instant::now();
    let res = tokio::time::timeout(
        Duration::from_millis(timeout_ms.clamp(200, 15000)),
        TcpStream::connect(&target),
    )
    .await;
    let latency_ms = start.elapsed().as_millis() as u64;

    match res {
        Ok(Ok(_)) => TcpCheckResult {
            host: host.into(),
            port,
            open: true,
            latency_ms,
            message: format!("Porta TCP {port} aperta e raggiungibile ({latency_ms} ms)."),
        },
        Ok(Err(e)) => TcpCheckResult {
            host: host.into(),
            port,
            open: false,
            latency_ms,
            message: format!("Connessione rifiutata o errore: {e}"),
        },
        Err(_) => TcpCheckResult {
            host: host.into(),
            port,
            open: false,
            latency_ms,
            message: "Timeout scaduto durante la connessione TCP.".into(),
        },
    }
}

pub async fn dns_lookup(host: &str) -> DnsLookupResult {
    let clean = host
        .trim()
        .trim_start_matches("https://")
        .trim_start_matches("http://")
        .split('/')
        .next()
        .unwrap_or("")
        .to_string();
    let start = Instant::now();
    match tokio::net::lookup_host(format!("{clean}:443")).await {
        Ok(addrs) => {
            let mut ips: Vec<String> = addrs.map(|a| a.ip().to_string()).collect();
            ips.sort();
            ips.dedup();
            DnsLookupResult {
                host: clean,
                addresses: ips,
                duration_ms: start.elapsed().as_millis() as u64,
                error: None,
            }
        }
        Err(e) => DnsLookupResult {
            host: clean,
            addresses: vec![],
            duration_ms: start.elapsed().as_millis() as u64,
            error: Some(e.to_string()),
        },
    }
}

pub async fn inspect_tls_cert(host: &str, port: u16) -> TlsCertResult {
    let clean_host = host
        .trim()
        .trim_start_matches("https://")
        .trim_start_matches("http://")
        .split('/')
        .next()
        .unwrap_or("")
        .split(':')
        .next()
        .unwrap_or("")
        .to_string();

    let empty = |err: String| TlsCertResult {
        host: clean_host.clone(),
        port,
        valid: false,
        subject: String::new(),
        issuer: String::new(),
        valid_from: String::new(),
        valid_until: String::new(),
        days_remaining: 0,
        is_expired: false,
        sans: vec![],
        error: Some(err),
    };

    let mut roots = RootCertStore::empty();
    roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    // Keep ring provider so Windows builds stay free of external OpenSSL/NASM toolchains.
    #[allow(deprecated)]
    let provider = Arc::new(tokio_rustls::rustls::crypto::ring::default_provider());
    let config = match ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
    {
        Ok(b) => b.with_root_certificates(roots).with_no_client_auth(),
        Err(e) => return empty(format!("Errore configurazione TLS: {e}")),
    };
    let connector = TlsConnector::from(Arc::new(config));

    let server_name = match ServerName::try_from(clean_host.clone()) {
        Ok(n) => n,
        Err(e) => return empty(format!("Hostname non valido: {e}")),
    };

    let tcp = match tokio::time::timeout(
        Duration::from_secs(6),
        TcpStream::connect(format!("{clean_host}:{port}")),
    )
    .await
    {
        Ok(Ok(s)) => s,
        Ok(Err(e)) => return empty(format!("Connessione TCP fallita: {e}")),
        Err(_) => return empty("Timeout connessione TLS.".into()),
    };

    let stream = match tokio::time::timeout(
        Duration::from_secs(6),
        connector.connect(server_name, tcp),
    )
    .await
    {
        Ok(Ok(s)) => s,
        Ok(Err(e)) => return empty(format!("Handshake TLS fallito: {e}")),
        Err(_) => return empty("Timeout handshake TLS.".into()),
    };

    let (_, session) = stream.get_ref();
    let Some(certs) = session.peer_certificates() else {
        return empty("Nessun certificato restituito dal server.".into());
    };
    let Some(leaf) = certs.first() else {
        return empty("Catena certificati vuota.".into());
    };

    let (_, parsed) = match X509Certificate::from_der(leaf.as_ref()) {
        Ok(res) => res,
        Err(e) => return empty(format!("Impossibile leggere certificato X.509: {e}")),
    };

    let not_before_ts = parsed.validity().not_before.timestamp();
    let not_after_ts = parsed.validity().not_after.timestamp();
    let now_ts = Utc::now().timestamp();
    let days_remaining = (not_after_ts - now_ts) / 86_400;

    let fmt_ts = |ts: i64| {
        DateTime::<Utc>::from_timestamp(ts, 0)
            .map(|d| d.to_rfc3339())
            .unwrap_or_default()
    };

    let mut sans = Vec::new();
    if let Ok(Some(san_ext)) = parsed.subject_alternative_name() {
        for name in &san_ext.value.general_names {
            if let GeneralName::DNSName(dns) = name {
                sans.push(dns.to_string());
            }
        }
    }

    TlsCertResult {
        host: clean_host,
        port,
        valid: days_remaining >= 0,
        subject: parsed.subject().to_string(),
        issuer: parsed.issuer().to_string(),
        valid_from: fmt_ts(not_before_ts),
        valid_until: fmt_ts(not_after_ts),
        days_remaining,
        is_expired: days_remaining < 0,
        sans,
        error: None,
    }
}
