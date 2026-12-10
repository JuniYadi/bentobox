use super::*;
use std::sync::Mutex as StdMutex;

/// Refresh state is process-wide (the in-flight guard and the in-memory index), so these tests run one at a time.
static SERIAL: StdMutex<()> = StdMutex::new(());

fn fixture(sonnet_input: f64) -> Vec<u8> {
    json!({
        "anthropic": {"models": {
            "claude-sonnet-4-5": {"id": "claude-sonnet-4-5", "cost": {"input": sonnet_input, "output": 15.0, "cache_read": 0.3, "cache_write": 3.75}, "limit": {"context": 200000}, "canonical_model_id": "anthropic/claude-sonnet-4-5"},
        }},
        "openai": {"models": {
            "gpt-5": {"id": "gpt-5", "cost": {"input": 1.25, "output": 10.0, "cache_read": 0.125}},
            "shared-model": {"id": "shared-model", "cost": {"input": 1.0, "output": 2.0}},
        }},
        "google": {"models": {
            "gemini-4-neon": {"id": "gemini-4-neon", "cost": {"input": 2.0, "output": 12.0, "cache_read": 0.2}},
        }},
        "opencode": {"models": {
            "big-pickle": {"id": "big-pickle", "cost": {"input": 0.0, "output": 0.0}},
        }},
        "reseller": {"models": {
            "shared-model": {"id": "shared-model", "cost": {"input": 9.0, "output": 9.0}},
            "no-price": {"id": "no-price"},
        }},
    }).to_string().into_bytes()
}

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("bentobox-pricing-{name}-{}-{}", std::process::id(), uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn open(dir: &Path) -> Store { Store::open(dir.join("test.sqlite")).unwrap() }

fn body(input: f64, etag: &str) -> Result<Fetched, String> { Ok(Fetched::Body { bytes: fixture(input), etag: Some(etag.into()) }) }

// [ADR-0084.D3] A reported model name resolves to one price, or to none; it is never guessed.
#[test]
fn model_names_resolve_to_one_price_or_none() {
    let index = PriceIndex::parse(&fixture(3.0), None).unwrap();
    let sonnet = index.resolve("claude", "claude-sonnet-4-5-20250929").expect("a date suffix is ignored");
    assert_eq!((sonnet.provider.as_str(), sonnet.rates.input, sonnet.rates.cache_write, sonnet.rates.context), ("anthropic", 3.0, 3.75, Some(200000)));
    assert_eq!(index.resolve("codex", "gpt-5[medium]").unwrap().model_id, "gpt-5", "a bracketed effort is ignored");
    assert_eq!(index.resolve("agy", "gemini-4-neon-high").unwrap().provider, "google", "a trailing effort word is ignored");
    assert_eq!(index.resolve("opencode", "opencode/big-pickle").unwrap().provider, "opencode", "a provider prefix is the hint");
    assert!(index.resolve("claude", "sonnet").is_none(), "an alias is not a model id");
    assert!(index.resolve("claude", "").is_none());
    assert!(index.resolve("claude", "no-price").is_none(), "a model without rates has no price");
    assert!(index.resolve("opencode", "shared-model").is_none(), "providers disagree and none is the harness's own");
    assert_eq!(index.resolve("codex", "shared-model").unwrap().rates.input, 1.0, "the harness's own provider wins");
}

// [ADR-0084.D2] Anything that is not a models.dev document is refused.
#[test]
fn parsing_rejects_data_that_is_not_models_dev() {
    assert!(PriceIndex::parse(b"not json", None).is_err());
    assert!(PriceIndex::parse(b"[]", None).is_err());
    assert!(PriceIndex::parse(b"{}", None).is_err());
    assert!(PriceIndex::parse(br#"{"a": {"models": {}}, "b": {"models": {}}}"#, None).is_err());
}

// [ADR-0084.D2] With no cache file the snapshot built into the app is used and labelled bundled.
#[test]
fn the_bundled_snapshot_is_used_without_a_cache() {
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let dir = temp_dir("bundled");
    let status = status(&open(&dir), &dir, now_ms()).unwrap();
    assert_eq!((status.source, status.fetched_at_ms, status.state.as_str()), (Source::Bundled, None, "stale"));
    assert!(status.models > 1000, "the snapshot holds the real catalogue");
}

// [ADR-0084.D2] A download is stored raw next to the database; within 24 hours nothing is fetched again, and a 304 only renews the time.
#[test]
fn a_refresh_stores_the_raw_file_and_is_not_due_again_for_a_day() {
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let (dir, now) = (temp_dir("fresh"), 1_000_000_000_000);
    let store = open(&dir);
    assert_eq!(acquire(&store, &dir, now, false).unwrap(), Acquire::Go(None));
    finish(&store, &dir, now, body(3.0, "\"v1\"")).unwrap();
    assert_eq!(std::fs::read(cache_path(&dir)).unwrap(), fixture(3.0), "the file is the raw download");
    let fresh = status(&store, &dir, now + 1000).unwrap();
    assert_eq!((fresh.source, fresh.state.as_str(), fresh.models), (Source::Downloaded, "fresh", 7));
    assert_eq!(acquire(&store, &dir, now + 23 * 3_600_000, false).unwrap(), Acquire::NotDue);

    let later = now + 25 * 3_600_000;
    assert_eq!(status(&store, &dir, later).unwrap().state, "stale");
    assert_eq!(acquire(&store, &dir, later, false).unwrap(), Acquire::Go(Some("\"v1\"".into())), "the stored etag makes the request conditional");
    finish(&store, &dir, later, Ok(Fetched::NotModified)).unwrap();
    assert_eq!(std::fs::read(cache_path(&dir)).unwrap(), fixture(3.0));
    assert_eq!(status(&store, &dir, later).unwrap().fetched_at_ms, Some(later));
}

// [ADR-0084.D2] A corrupt or failed download leaves the previous cache in use and backs off before retrying; a forced refresh does not wait.
#[test]
fn a_bad_download_keeps_the_old_cache_and_backs_off() {
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let (dir, now) = (temp_dir("failed"), 1_000_000_000_000);
    let store = open(&dir);
    assert!(matches!(acquire(&store, &dir, now, false).unwrap(), Acquire::Go(_)));
    finish(&store, &dir, now, body(3.0, "\"v1\"")).unwrap();

    let later = now + 25 * 3_600_000;
    assert!(matches!(acquire(&store, &dir, later, false).unwrap(), Acquire::Go(_)));
    assert!(finish(&store, &dir, later, Ok(Fetched::Body { bytes: b"<html>oops</html>".to_vec(), etag: None })).is_err());
    assert_eq!(std::fs::read(cache_path(&dir)).unwrap(), fixture(3.0), "the old file survives");
    assert!(!dir.join("models-dev.json.tmp").exists());
    let failed = status(&store, &dir, later).unwrap();
    assert_eq!(failed.state, "failed");
    assert!(failed.last_error.is_some() && failed.retry_at_ms.is_some_and(|at| at > later));
    assert_eq!(acquire(&store, &dir, later + 60_000, false).unwrap(), Acquire::NotDue, "backoff holds the automatic retry");
    assert!(matches!(acquire(&store, &dir, later + 60_000, true).unwrap(), Acquire::Go(_)), "Refresh now does not wait");
    finish(&store, &dir, later + 60_000, Err("offline".into())).unwrap_err();
}

// [ADR-0084.D2] A live lock refuses a second refresh; a lock left by a crash expires.
#[test]
fn the_refresh_lock_refuses_a_second_refresh_until_it_expires() {
    let _serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let (dir, now) = (temp_dir("lock"), 1_000_000_000_000);
    let store = open(&dir);
    assert!(matches!(acquire(&store, &dir, now, true).unwrap(), Acquire::Go(_)));
    assert_eq!(acquire(&store, &dir, now + 1000, true).unwrap(), Acquire::Busy);
    assert_eq!(status(&store, &dir, now + 1000).unwrap().state, "refreshing");
    finish(&store, &dir, now + 2000, body(3.0, "\"v1\"")).unwrap();
    assert!(matches!(acquire(&store, &dir, now + 3000, true).unwrap(), Acquire::Go(_)), "finishing releases the lock");
    finish(&store, &dir, now + 3000, Ok(Fetched::NotModified)).unwrap();

    // Another process crashed mid-refresh: only the stored state remains, and it is stale after two minutes.
    write_state(&store, &State { kind: "refreshing".into(), since_ms: now, ..State::default() }).unwrap();
    assert_eq!(acquire(&store, &dir, now + 60_000, true).unwrap(), Acquire::Busy);
    assert!(matches!(acquire(&store, &dir, now + 121_000, true).unwrap(), Acquire::Go(_)));
    finish(&store, &dir, now + 121_000, Ok(Fetched::NotModified)).unwrap();
}
