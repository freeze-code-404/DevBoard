use crate::storage::{ClipboardEntry, Storage};
use chrono::Utc;
use uuid::Uuid;

pub fn classify_clipboard(text: &str) -> String {
    let t = text.trim();
    if t.is_empty() {
        return "text".into();
    }
    if t.starts_with("curl ") || t.starts_with("curl\t") {
        return "curl".into();
    }
    if t.split('.').count() == 3 && t.starts_with("eyJ") && !t.contains(' ') {
        return "jwt".into();
    }
    if (t.starts_with('{') && t.ends_with('}')) || (t.starts_with('[') && t.ends_with(']')) {
        if serde_json::from_str::<serde_json::Value>(t).is_ok() {
            return "json".into();
        }
    }
    if (t.starts_with("http://") || t.starts_with("https://")) && !t.contains('\n') && !t.contains(' ') {
        return "url".into();
    }
    if t.starts_with('#') && (t.len() == 4 || t.len() == 7 || t.len() == 9) && t[1..].chars().all(|c| c.is_ascii_hexdigit()) {
        return "color".into();
    }
    if t.contains("fn ") || t.contains("function ") || t.contains("SELECT ") || t.contains("import ") || t.contains("class ") || t.contains("const ") {
        return "code".into();
    }
    "text".into()
}

pub fn read_system_clipboard() -> Option<String> {
    let mut cb = arboard::Clipboard::new().ok()?;
    cb.get_text().ok()
}

pub fn write_system_clipboard(text: &str) -> Result<(), String> {
    let mut cb = arboard::Clipboard::new().map_err(|e| format!("Clipboard unavailable: {e}"))?;
    cb.set_text(text.to_string())
        .map_err(|e| format!("Failed to write clipboard: {e}"))
}

pub fn record_clipboard_item(storage: &Storage, content: &str) -> Vec<ClipboardEntry> {
    let settings = storage.load_settings();
    if settings.clipboard_paused || !settings.clipboard_watcher {
        return storage.load_clipboard();
    }
    let trimmed = content.trim();
    if trimmed.is_empty() || trimmed.len() > 200_000 {
        return storage.load_clipboard();
    }
    let mut items = storage.load_clipboard();
    if items.first().map(|i| i.content == content).unwrap_or(false) {
        return items;
    }
    if let Some(existing_idx) = items.iter().position(|i| i.content == content && !i.pinned) {
        let mut entry = items.remove(existing_idx);
        entry.created_at = Utc::now().timestamp();
        items.insert(0, entry);
    } else if !items.iter().any(|i| i.content == content && i.pinned) {
        items.insert(
            0,
            ClipboardEntry {
                id: Uuid::new_v4().to_string(),
                content: content.to_string(),
                kind: classify_clipboard(content),
                pinned: false,
                created_at: Utc::now().timestamp(),
            },
        );
    }
    // Keep all pinned + latest 60 unpinned
    let mut unpinned_count = 0;
    items.retain(|i| {
        if i.pinned {
            true
        } else {
            unpinned_count += 1;
            unpinned_count <= 60
        }
    });
    let _ = storage.save_clipboard(&items);
    items
}

pub fn toggle_pin(storage: &Storage, id: &str) -> Vec<ClipboardEntry> {
    let mut items = storage.load_clipboard();
    if let Some(item) = items.iter_mut().find(|i| i.id == id) {
        item.pinned = !item.pinned;
    }
    let _ = storage.save_clipboard(&items);
    items
}

pub fn delete_entry(storage: &Storage, id: &str) -> Vec<ClipboardEntry> {
    let mut items = storage.load_clipboard();
    items.retain(|i| i.id != id);
    let _ = storage.save_clipboard(&items);
    items
}

pub fn clear_unpinned(storage: &Storage) -> Vec<ClipboardEntry> {
    let mut items = storage.load_clipboard();
    items.retain(|i| i.pinned);
    let _ = storage.save_clipboard(&items);
    items
}
