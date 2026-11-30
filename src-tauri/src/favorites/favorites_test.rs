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

// [ADR-0032.D3] Harness, model, and effort distinguish persistent favorite tuples.
#[test]
fn favorite_combinations_survive_reopen_independently() {
    let dir = std::env::temp_dir().join(format!("bentobox-favorite-tuples-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("db.sqlite");
    let store = Store::open(&path).unwrap();
    let default = store.favorite_add("a", Some("model"), None, "Default effort").unwrap();
    let low = store.favorite_add("a", Some("model"), Some("low"), "Low effort").unwrap();
    let high = store.favorite_add("a", Some("model"), Some("high"), "High effort").unwrap();
    let other = store.favorite_add("b", Some("model"), Some("low"), "Other harness").unwrap();
    assert_eq!(store.favorite_add("a", Some("model"), Some("low"), "Duplicate").unwrap(), low);
    drop(store);
    let store = Store::open(&path).unwrap();
    assert_eq!(store.favorites_list().unwrap(), vec![default.clone(), low.clone(), high.clone(), other.clone()]);
    store.favorite_remove(low.id).unwrap();
    assert_eq!(store.favorites_list().unwrap(), vec![default, high, other]);
    drop(store);
    std::fs::remove_dir_all(dir).unwrap();
}
