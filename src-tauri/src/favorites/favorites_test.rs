use super::*;

// [ADR-0024.D2] Favorites preserve null keys and the original name across duplicate adds and reopen.
#[test]
fn favorites_round_trip_and_remove() {
    let dir = std::env::temp_dir().join(format!("bentobox-favorites-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("db.sqlite");
    let store = Store::open(&path).unwrap();
    let first = store.favorite_add("codex", None, None, "Default model").unwrap();
    assert_eq!(first, store.favorite_add("codex", None, None, "Changed").unwrap());
    let second = store.favorite_add("codex", Some("model"), Some("high"), "Model").unwrap();
    drop(store);
    let store = Store::open(&path).unwrap();
    assert_eq!(store.favorites_list().unwrap(), vec![first.clone(), second]);
    store.favorite_remove(first.id).unwrap();
    assert!(store.favorite_remove(first.id).is_err());
    drop(store);
    std::fs::remove_dir_all(dir).unwrap();
}
