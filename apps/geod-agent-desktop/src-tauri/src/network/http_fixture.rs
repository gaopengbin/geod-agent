//! A real HTTP loopback listener. Only the client owns the request deadline.
//! Dropping the fixture unblocks recv even if the client never connected.
use std::{sync::Arc, thread};
use tiny_http::{Request, Server};

pub(crate) struct Fixture<T> {
    server: Arc<Server>,
    worker: Option<thread::JoinHandle<Vec<T>>>,
}

impl<T: Send + 'static> Fixture<T> {
    pub(crate) fn spawn(
        count: usize,
        mut handle: impl FnMut(Request) -> T + Send + 'static,
    ) -> Self {
        let server = Arc::new(Server::http("127.0.0.1:0").expect("bind HTTP fixture"));
        let listener = server.clone();
        let worker = thread::spawn(move || {
            (0..count)
                .map_while(|_| listener.recv().ok())
                .map(&mut handle)
                .collect()
        });
        Self {
            server,
            worker: Some(worker),
        }
    }

    pub(crate) fn url(&self, path: &str) -> String {
        format!("http://{}{path}", self.server.server_addr())
    }

    pub(crate) fn finish(mut self) -> Vec<T> {
        self.server.unblock();
        self.worker
            .take()
            .unwrap()
            .join()
            .expect("HTTP fixture worker")
    }
}

impl<T> Drop for Fixture<T> {
    fn drop(&mut self) {
        if let Some(worker) = self.worker.take() {
            self.server.unblock();
            let _ = worker.join();
        }
    }
}

#[test]
fn no_request_does_not_leave_a_listener_or_worker_waiting() {
    let fixture = Fixture::spawn(1, |_| ());
    assert!(fixture.finish().is_empty());
}
