//! Concurrent writes to distinct Windows vault entries have returned success
//! and then disappeared in local tests. Order each native call across the
//! desktop and companion. The guard holds no data and never replays a call.
pub(crate) struct Entry(keyring::Entry);

impl Entry {
    pub(crate) fn new(service: &str, user: &str) -> keyring::Result<Self> {
        keyring::Entry::new(service, user).map(Self)
    }

    pub(crate) fn get_password(&self) -> keyring::Result<String> {
        access(|| self.0.get_password())
    }

    pub(crate) fn set_password(&self, password: &str) -> keyring::Result<()> {
        access(|| self.0.set_password(password))
    }

    pub(crate) fn delete_credential(&self) -> keyring::Result<()> {
        access(|| self.0.delete_credential())
    }
}

fn access<T>(operation: impl FnOnce() -> keyring::Result<T>) -> keyring::Result<T> {
    #[cfg(windows)]
    let _guard = vault_lock().map_err(|e| keyring::Error::NoStorageAccess(Box::new(e)))?;
    operation()
}

#[cfg(windows)]
struct VaultGuard(std::os::windows::io::OwnedHandle);

#[cfg(windows)]
impl Drop for VaultGuard {
    fn drop(&mut self) {
        use std::os::windows::io::AsRawHandle;
        // SAFETY: access is synchronous. Only the thread which acquired this
        // mutex can drop the guard. OwnedHandle then closes the handle.
        unsafe {
            windows_sys::Win32::System::Threading::ReleaseMutex(self.0.as_raw_handle());
        }
    }
}

#[cfg(windows)]
fn vault_lock() -> std::io::Result<VaultGuard> {
    use std::{
        io,
        os::windows::io::{FromRawHandle, OwnedHandle},
    };
    use windows_sys::Win32::{
        Foundation::{WAIT_ABANDONED, WAIT_OBJECT_0, WAIT_TIMEOUT},
        System::Threading::{CreateMutexW, WaitForSingleObject},
    };
    // LocalAppData can differ across profiles that still share one vault.
    // Use the Windows session namespace and never hold this over IPC/await.
    let name: Vec<u16> = "Local\\GeoD.Agent.CredentialStore.v1\0"
        .encode_utf16()
        .collect();
    // SAFETY: a terminated name and default security. No initial ownership.
    // The handle is live during the wait and closed on every failure path.
    unsafe {
        let raw = CreateMutexW(std::ptr::null(), 0, name.as_ptr());
        if raw.is_null() {
            return Err(io::Error::last_os_error());
        }
        let handle = OwnedHandle::from_raw_handle(raw);
        match WaitForSingleObject(raw, 15_000) {
            WAIT_OBJECT_0 | WAIT_ABANDONED => Ok(VaultGuard(handle)),
            WAIT_TIMEOUT => Err(io::Error::new(
                io::ErrorKind::TimedOut,
                "credential store busy",
            )),
            _ => Err(io::Error::last_os_error()),
        }
    }
}

#[cfg(all(windows, test))]
mod tests {
    use super::*;
    use std::thread;

    struct TestEntry(Entry);
    impl Drop for TestEntry {
        fn drop(&mut self) {
            let result = self.0.delete_credential();
            if !thread::panicking() {
                result.expect("clean up synthetic vault entry");
            }
        }
    }

    #[test]
    fn independent_credentials_survive_a_parallel_write_batch() {
        let scope = uuid::Uuid::new_v4();
        let entries = thread::scope(|s| {
            let writers: Vec<_> = (0..6)
                .map(|n| {
                    s.spawn(move || {
                        let account = format!("{scope}-{n}");
                        let entry =
                            TestEntry(Entry::new("GeoD-fake-vault-test", &account).unwrap());
                        entry.0.set_password(&format!("fixture-{n}")).unwrap();
                        entry
                    })
                })
                .collect();
            writers
                .into_iter()
                .map(|w| w.join().unwrap())
                .collect::<Vec<_>>()
        });
        // Read only after every writer completed. An immediate same-thread
        // round trip by itself misses lost writes from a concurrent writer.
        for (n, entry) in entries.iter().enumerate() {
            assert_eq!(entry.0.get_password().unwrap(), format!("fixture-{n}"));
        }
    }
}
