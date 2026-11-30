use super::*;

#[test]
fn configured_limit_serializes_harness_attempts_and_allows_cancellation() { // [ADR-0017.D1]
    tauri::async_runtime::block_on(async {
        let store = Store::open(":memory:").unwrap();
        store.connection().unwrap().execute("INSERT INTO settings (key,value_type,value) VALUES ('harness.claude.concurrency','string','\"1\"')", []).unwrap();
        let runner = Runner::with_emitter(store, Arc::new(|_, _| {}));
        let (stop, receiver) = watch::channel(false);
        let first = runner.reserve_harness("claude", receiver.clone()).await.unwrap().unwrap();
        assert!(tokio::time::timeout(Duration::from_millis(30), runner.reserve_harness("claude", receiver.clone())).await.is_err());
        drop(first);
        let second = tokio::time::timeout(Duration::from_secs(2), runner.reserve_harness("claude", receiver.clone())).await.unwrap().unwrap().unwrap();
        stop.send_replace(true);
        assert!(runner.reserve_harness("claude", receiver).await.unwrap().is_none());
        drop(second);
    });
}
