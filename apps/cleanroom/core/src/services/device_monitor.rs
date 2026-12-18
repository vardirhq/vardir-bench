use std::{
    io::{BufRead, BufReader},
    thread,
    time::Duration,
};

use crate::services::adb::runner::AdbRunner;

/// Watch ADB for phones being plugged in, unplugged or authorised, and call
/// `on_change` each time. Runs on its own thread for the life of the process,
/// restarting the watch if ADB goes away.
pub fn start(on_change: impl Fn() + Send + 'static) {
    thread::spawn(move || loop {
        let Some(adb) = AdbRunner::detect() else {
            thread::sleep(Duration::from_secs(5));
            continue;
        };

        let Ok(mut child) = adb.spawn_track_devices() else {
            thread::sleep(Duration::from_secs(5));
            continue;
        };

        let Some(stdout) = child.stdout.take() else {
            let _ = child.kill();
            thread::sleep(Duration::from_secs(5));
            continue;
        };

        let reader = BufReader::new(stdout);
        for line in reader.lines() {
            match line {
                Ok(_) => on_change(),
                Err(_) => break,
            }
        }

        let _ = child.kill();
        thread::sleep(Duration::from_secs(1));
    });
}
