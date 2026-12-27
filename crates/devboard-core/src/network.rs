use crate::storage::{HttpHistoryEntry, KeyValuePair, SavedHttpRequest, Storage};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::net::TcpStream;
use tokio_rustls::rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use tokio_rustls::rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use tokio_rustls::rustls::{ClientConfig, DigitallySignedStruct, RootCertStore, SignatureScheme};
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
    #[serde(default)]
    pub trust_warning: Option<String>,
    pub error: Option<String>,
}

pub(crate) fn substitute_vars(input: &str, vars: &[KeyValuePair]) -> String {
    let mut out = input.to_string();
    for kv in vars {
        if kv.enabled && !kv.key.trim().is_empty() {
            let needle = format!("{{{{{}}}}}", kv.key.trim());
            out = out.replace(&needle, &kv.value);
        }
    }
    out
}

/// reqwest's own message stops at "error sending request"; the useful part ("connection refused",
/// "certificate expired"…) is in the source chain.
fn error_chain(err: &dyn std::error::Error) -> String {
    let mut parts = vec![err.to_string()];
    let mut source = err.source();
    while let Some(e) = source {
        let text = e.to_string();
        if !parts.iter().any(|p| p.contains(&text)) {
            parts.push(text);
        }
        source = e.source();
    }
    parts.join(" → ")
}

pub async fn send_http_request(
    storage: &Storage,
    req: SavedHttpRequest,
) -> HttpResponseResult {
    let store_snapshot = storage.load_http_store();
    let env_vars = &store_snapshot.env_vars;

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

    let resolved_url = substitute_vars(req.url.trim(), env_vars);
    let mut url = match reqwest::Url::parse(&resolved_url) {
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
                error: Some(format!("URL non valido ({resolved_url}): {e}")),
            };
        }
    };

    let params: Vec<_> = req.params.iter().filter(|p| p.enabled && !p.key.trim().is_empty()).collect();
    // `query_pairs_mut` alone already appends a stray `?`, so touch the URL only when needed.
    if !params.is_empty() {
        let mut qp = url.query_pairs_mut();
        for p in params {
            qp.append_pair(p.key.trim(), &substitute_vars(&p.value, env_vars));
        }
    }

    let mut has_content_type = false;
    let mut builder = client.request(method, url.clone());
    for KeyValuePair { key, value, enabled } in &req.headers {
        if *enabled && !key.trim().is_empty() {
            if key.trim().eq_ignore_ascii_case("content-type") {
                has_content_type = true;
            }
            builder = builder.header(key.trim(), substitute_vars(value, env_vars));
        }
    }

    match req.auth_type.as_str() {
        "bearer" if !req.auth_token.trim().is_empty() => {
            builder = builder.bearer_auth(substitute_vars(req.auth_token.trim(), env_vars));
        }
        "basic" if !req.auth_user.is_empty() => {
            builder = builder.basic_auth(
                substitute_vars(&req.auth_user, env_vars),
                Some(substitute_vars(&req.auth_pass, env_vars)),
            );
        }
        _ => {}
    }

    let resolved_body = substitute_vars(&req.body, env_vars);
    if !resolved_body.is_empty() && !matches!(req.method.to_uppercase().as_str(), "GET" | "HEAD") {
        let trimmed = resolved_body.trim();
        if !has_content_type && ((trimmed.starts_with('{') && trimmed.ends_with('}')) || (trimmed.starts_with('[') && trimmed.ends_with(']'))) {
            builder = builder.header("Content-Type", "application/json");
        }
        builder = builder.body(resolved_body);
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
            let (bytes, body_error) = match resp.bytes().await {
                Ok(b) => (b, None),
                Err(e) => (Default::default(), Some(format!("Risposta interrotta: {}", error_chain(&e)))),
            };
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
                error: body_error,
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
            error: Some(error_chain(&e)),
        },
    };

    let mut store = storage.load_http_store();
    store.history.insert(
        0,
        HttpHistoryEntry {
            id: Uuid::new_v4().to_string(),
            method: req.method.to_uppercase(),
            url: resolved_url,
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

pub async fn batch_port_scan(host: &str, ports: &[u16]) -> Vec<TcpCheckResult> {
    let mut handles = Vec::new();
    for &port in ports.iter().take(24) {
        let h = host.to_string();
        handles.push(tokio::spawn(async move { tcp_port_check(&h, port, 1200).await }));
    }
    let mut results = Vec::new();
    for handle in handles {
        if let Ok(res) = handle.await {
            results.push(res);
        }
    }
    results.sort_by_key(|r| r.port);
    results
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

/// Diagnostic-only certificate verifier used strictly as a fallback in `inspect_tls_cert`
/// so expired or self-signed certificates can still be inspected and reported with `trust_warning`.
#[derive(Debug)]
struct DiagnosticNoVerify;

impl ServerCertVerifier for DiagnosticNoVerify {
    fn verify_server_cert(
        &self,
        _end_entity: &CertificateDer<'_>,
        _intermediates: &[CertificateDer<'_>],
        _server_name: &ServerName<'_>,
        _ocsp_response: &[u8],
        _now: UnixTime,
    ) -> Result<ServerCertVerified, tokio_rustls::rustls::Error> {
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        _message: &[u8],
        _cert: &CertificateDer<'_>,
        _dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, tokio_rustls::rustls::Error> {
        Ok(HandshakeSignatureValid::assertion())
    }

    fn verify_tls13_signature(
        &self,
        _message: &[u8],
        _cert: &CertificateDer<'_>,
        _dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, tokio_rustls::rustls::Error> {
        Ok(HandshakeSignatureValid::assertion())
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        vec![
            SignatureScheme::RSA_PKCS1_SHA256,
            SignatureScheme::RSA_PKCS1_SHA384,
            SignatureScheme::RSA_PKCS1_SHA512,
            SignatureScheme::ECDSA_NISTP256_SHA256,
            SignatureScheme::ECDSA_NISTP384_SHA384,
            SignatureScheme::RSA_PSS_SHA256,
            SignatureScheme::RSA_PSS_SHA384,
            SignatureScheme::RSA_PSS_SHA512,
            SignatureScheme::ED25519,
        ]
    }
}

async fn fetch_peer_leaf_cert(
    clean_host: &str,
    port: u16,
    strict: bool,
) -> Result<Vec<u8>, String> {
    #[allow(deprecated)]
    let provider = Arc::new(tokio_rustls::rustls::crypto::ring::default_provider());
    let config = if strict {
        let mut roots = RootCertStore::empty();
        roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
        ClientConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .map_err(|e| format!("Errore configurazione TLS: {e}"))?
            .with_root_certificates(roots)
            .with_no_client_auth()
    } else {
        ClientConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .map_err(|e| format!("Errore configurazione TLS: {e}"))?
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(DiagnosticNoVerify))
            .with_no_client_auth()
    };

    let connector = TlsConnector::from(Arc::new(config));
    let server_name = ServerName::try_from(clean_host.to_string())
        .map_err(|e| format!("Hostname non valido: {e}"))?;

    let tcp = tokio::time::timeout(
        Duration::from_secs(6),
        TcpStream::connect(format!("{clean_host}:{port}")),
    )
    .await
    .map_err(|_| "Timeout connessione TLS.".to_string())?
    .map_err(|e| format!("Connessione TCP fallita: {e}"))?;

    let stream = tokio::time::timeout(
        Duration::from_secs(6),
        connector.connect(server_name, tcp),
    )
    .await
    .map_err(|_| "Timeout handshake TLS.".to_string())?
    .map_err(|e| format!("Handshake TLS fallito: {e}"))?;

    let (_, session) = stream.get_ref();
    let certs = session
        .peer_certificates()
        .ok_or("Nessun certificato restituito dal server.")?;
    let leaf = certs.first().ok_or("Catena certificati vuota.")?;
    Ok(leaf.as_ref().to_vec())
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
        trust_warning: None,
        error: Some(err),
    };

    let (leaf_der, trust_warning) = match fetch_peer_leaf_cert(&clean_host, port, true).await {
        Ok(der) => (der, None),
        Err(strict_err) => match fetch_peer_leaf_cert(&clean_host, port, false).await {
            Ok(der) => (der, Some(strict_err)),
            Err(_) => return empty(strict_err),
        },
    };

    let (_, parsed) = match X509Certificate::from_der(&leaf_der) {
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
        valid: days_remaining >= 0 && trust_warning.is_none(),
        subject: parsed.subject().to_string(),
        issuer: parsed.issuer().to_string(),
        valid_from: fmt_ts(not_before_ts),
        valid_until: fmt_ts(not_after_ts),
        days_remaining,
        is_expired: days_remaining < 0,
        sans,
        trust_warning,
        error: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn substitutes_http_env_vars() {
        let vars = vec![
            KeyValuePair { key: "BASE_URL".into(), value: "http://127.0.0.1:8080".into(), enabled: true },
            KeyValuePair { key: "DISABLED".into(), value: "secret".into(), enabled: false },
        ];
        assert_eq!(
            substitute_vars("{{BASE_URL}}/v1/{{DISABLED}}", &vars),
            "http://127.0.0.1:8080/v1/{{DISABLED}}"
        );
    }

    #[tokio::test]
    async fn batch_port_scan_detects_open_ephemeral_port() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let open_port = listener.local_addr().unwrap().port();
        let results = batch_port_scan("127.0.0.1", &[open_port, 1]).await;
        assert_eq!(results.len(), 2);
        assert!(results.iter().any(|r| r.port == open_port && r.open));
        assert!(results.iter().any(|r| r.port == 1 && !r.open));
    }
}
