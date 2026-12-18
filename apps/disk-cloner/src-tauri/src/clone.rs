use crate::models::{CloneProgress, CloneResult, RunPhase, StartCloneResponse};
use crate::operation::{Operation, Plan};
use std::io::{BufRead, BufReader, Read, Seek};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

const VERIFY_BUFFER_SIZE: usize = 4 * 1024 * 1024;

pub fn spawn_clone(app: AppHandle, mut plan: Plan) -> StartCloneResponse {
    let response = StartCloneResponse {
        run_id: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis()
            .to_string(),
        command_preview: plan.config.command_preview.clone(),
        total_bytes: plan.config.total_bytes,
        verify_after_clone: plan.config.verify_after_clone,
    };
    std::thread::spawn(move || {
        let started = Instant::now();
        let mut progress = CloneProgress::new(RunPhase::Clone, plan.config.total_bytes);
        let outcome = run(&app, &mut plan, started, &mut progress);
        let success = outcome.is_ok();
        let result = result_from_progress(
            &progress,
            progress.phase,
            success,
            started.elapsed(),
            outcome.unwrap_or_else(|e| e),
            progress.raw_output.clone(),
            plan.config.verify_after_clone,
            success && plan.config.verify_after_clone,
        );
        clear_running_flag(&app);
        let _ = app.emit("clone-finished", result);
    });
    response
}

fn run(
    app: &AppHandle,
    plan: &mut Plan,
    started: Instant,
    progress: &mut CloneProgress,
) -> Result<String, String> {
    let mut prepared = plan
        .prepare()
        .map_err(|e| format!("Cannot open drive or create a new output: {e}"))?;
    if cancellation_requested(app) {
        return Err("Stopped before launch.".into());
    }
    let mut child = prepared
        .command
        .spawn()
        .map_err(|e| format!("Cannot start {}: {e}", plan.program))?;
    drop(prepared.command);
    let state = app.state::<crate::CloneRunState>();
    if let Ok(mut pid) = state.active_pid.lock() {
        *pid = Some(child.id() as i32);
        if cancellation_requested(app) {
            let _ = child.kill();
        }
    }
    let mut reader = BufReader::new(prepared.output);
    loop {
        let line = match read_progress_record(&mut reader) {
            Ok(Some(line)) => line,
            Ok(None) => break,
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(e.to_string());
            }
        };
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        if progress.raw_output.len() >= 256 {
            progress.raw_output.remove(0);
        }
        progress.raw_output.push(line.into());
        progress.elapsed_secs = started.elapsed().as_secs();
        if plan.program == "dd" {
            if let Some(parsed) = parse_progress_line(line) {
                progress.bytes_copied = parsed.bytes_copied;
                progress.speed_bytes_per_sec = parsed.speed_bytes_per_sec;
                progress.percent = compute_percent(progress.bytes_copied, progress.total_bytes);
                progress.eta_secs = compute_eta(
                    progress.bytes_copied,
                    progress.total_bytes,
                    progress.speed_bytes_per_sec,
                )
                .map(|d| d.as_secs());
            }
        } else if let Some((_, fraction)) = line.split_once("pct rescued:") {
            if let Ok(percent) = fraction
                .split('%')
                .next()
                .unwrap_or("")
                .trim()
                .parse::<f32>()
            {
                progress.percent = percent / 100.;
                progress.bytes_copied =
                    (progress.total_bytes as f64 * progress.percent as f64) as u64;
            }
        }
        let _ = app.emit("clone-progress", &*progress);
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    if let Ok(mut pid) = state.active_pid.lock() {
        *pid = None;
    }
    if cancellation_requested(app) {
        return Err("Stopped. Any output may be incomplete.".into());
    }
    if !status.success() {
        let detail = progress
            .raw_output
            .iter()
            .find(|line| line.starts_with(plan.program))
            .or(progress.raw_output.last())
            .cloned()
            .unwrap_or_default();
        return Err(format!(
            "{} returned {status}. {detail} See the run log for details.",
            plan.program
        ));
    }
    if plan.program == "dd" && progress.bytes_copied != progress.total_bytes {
        return Err("Transfer ended before the expected byte count was confirmed.".into());
    }
    if let Some(dir) = prepared.recovery_dir {
        use std::os::fd::AsRawFd;
        let map = std::fs::read_to_string(format!("/proc/self/fd/{}/disk.map", dir.as_raw_fd()))
            .map_err(|e| e.to_string())?;
        progress.bytes_copied = recovered_bytes(&map);
        if progress.bytes_copied != progress.total_bytes {
            return Err(
                "Partial recovery. Keep disk.img and disk.map for further rescue attempts.".into(),
            );
        }
    }
    if let Some((mut source, mut target)) = prepared.compare {
        progress.phase = RunPhase::Verify;
        source
            .rewind()
            .and_then(|_| target.rewind())
            .map_err(|e| e.to_string())?;
        let result = verify_readers(
            source.take(progress.total_bytes),
            target,
            progress.total_bytes,
            std::mem::take(&mut progress.raw_output),
            || cancellation_requested(app),
            |mut p| {
                p.elapsed_secs = started.elapsed().as_secs();
                let _ = app.emit("clone-progress", p);
            },
        );
        let ok = result.is_ok();
        let summary = result.unwrap_or_else(|e| e);
        progress.raw_output = summary.raw_output;
        if !ok {
            return Err(summary.message);
        }
        return Ok("Full byte comparison passed.".into());
    }
    Ok(match plan.operation {
        Operation::Read => "All requested sectors were readable.",
        Operation::Benchmark => "Direct sequential read completed.",
        Operation::Health => "SMART reported no errors. Review attributes in the log.",
        Operation::Recover => "All bytes rescued. Keep disk.img and disk.map together.",
        Operation::Wipe => {
            "The device accepted secure discard. Physical erasure cannot be verified by MLDC."
        }
        Operation::Signatures => "wipefs completed. File contents may still be recoverable.",
        _ => "Transfer completed without a comparison.",
    }
    .into())
}

fn recovered_bytes(map: &str) -> u64 {
    map.lines()
        .filter_map(|line| {
            let mut fields = line.split_whitespace();
            let start = fields.next()?;
            let size = fields.next()?;
            if !start.starts_with("0x") || fields.next()? != "+" {
                return None;
            }
            u64::from_str_radix(size.strip_prefix("0x")?, 16).ok()
        })
        .sum()
}

fn read_progress_record<R: BufRead>(reader: &mut R) -> Result<Option<String>, std::io::Error> {
    let mut buffer = Vec::new();

    loop {
        let available = reader.fill_buf()?;
        if available.is_empty() {
            if buffer.is_empty() {
                return Ok(None);
            }
            return Ok(Some(String::from_utf8_lossy(&buffer).into_owned()));
        }

        if let Some(idx) = available
            .iter()
            .position(|byte| *byte == b'\r' || *byte == b'\n')
        {
            buffer.extend_from_slice(&available[..idx]);

            let delimiter = available[idx];
            let mut consume_len = idx + 1;
            if delimiter == b'\r' && available.get(idx + 1) == Some(&b'\n') {
                consume_len += 1;
            }
            reader.consume(consume_len);

            return Ok(Some(String::from_utf8_lossy(&buffer).into_owned()));
        }

        let len = available.len();
        buffer.extend_from_slice(available);
        reader.consume(len);
    }
}

#[derive(Debug)]
struct VerificationSummary {
    message: String,
    raw_output: Vec<String>,
}

fn verify_readers<R1: Read, R2: Read, F: FnMut(CloneProgress)>(
    mut source: R1,
    mut target: R2,
    total_bytes: u64,
    mut raw_output: Vec<String>,
    should_cancel: impl Fn() -> bool,
    mut emit_progress: F,
) -> Result<VerificationSummary, VerificationSummary> {
    let started_at = Instant::now();
    let mut source_buffer = vec![0_u8; VERIFY_BUFFER_SIZE];
    let mut target_buffer = vec![0_u8; VERIFY_BUFFER_SIZE];
    let mut verified_bytes = 0_u64;
    let mut progress = CloneProgress::new(RunPhase::Verify, total_bytes);

    raw_output.push("Starting full-device verification pass.".to_owned());

    loop {
        if should_cancel() {
            let message = "Verification stopped by user.".to_owned();
            raw_output.push(message.clone());
            return Err(VerificationSummary {
                message,
                raw_output,
            });
        }

        let source_read = match source.read(&mut source_buffer) {
            Ok(bytes) => bytes,
            Err(err) => {
                let message = format!("Verification failed reading source: {err}");
                raw_output.push(message.clone());
                return Err(VerificationSummary {
                    message,
                    raw_output,
                });
            }
        };

        if source_read == 0 {
            break;
        }

        let mut target_read = 0;
        while target_read < source_read {
            match target.read(&mut target_buffer[target_read..source_read]) {
                Ok(0) => {
                    let message =
                        "Verification failed: target ended before the source data.".to_owned();
                    raw_output.push(message.clone());
                    return Err(VerificationSummary {
                        message,
                        raw_output,
                    });
                }
                Ok(bytes) => {
                    target_read += bytes;
                }
                Err(err) => {
                    let message = format!("Verification failed reading target: {err}");
                    raw_output.push(message.clone());
                    return Err(VerificationSummary {
                        message,
                        raw_output,
                    });
                }
            }
        }

        if source_buffer[..source_read] != target_buffer[..source_read] {
            let message = format!(
                "Verification failed: mismatch detected at byte offset {}.",
                verified_bytes
            );
            raw_output.push(message.clone());
            return Err(VerificationSummary {
                message,
                raw_output,
            });
        }

        verified_bytes = verified_bytes.saturating_add(source_read as u64);
        progress.bytes_copied = verified_bytes.min(total_bytes);
        progress.percent = compute_percent(progress.bytes_copied, total_bytes);
        progress.elapsed_secs = started_at.elapsed().as_secs();
        progress.speed_bytes_per_sec = average_speed(progress.bytes_copied, started_at.elapsed());
        progress.eta_secs = compute_eta(
            progress.bytes_copied,
            total_bytes,
            progress.speed_bytes_per_sec,
        )
        .map(|duration| duration.as_secs());

        if verified_bytes < total_bytes && verified_bytes % (64 * 1024 * 1024) != 0 {
            continue;
        }
        if raw_output.len() >= 256 {
            raw_output.remove(0);
        }
        let log_line = format!(
            "Verified {} of {}.",
            crate::models::format_bytes(progress.bytes_copied),
            crate::models::format_bytes(total_bytes)
        );
        raw_output.push(log_line);
        progress.raw_output = raw_output.clone();
        emit_progress(progress.clone());
    }

    if verified_bytes != total_bytes {
        return Err(VerificationSummary {
            message: "Verification source length changed.".into(),
            raw_output,
        });
    }
    raw_output.push("Verification completed successfully.".to_owned());
    Ok(VerificationSummary {
        message: "Verification completed successfully.".to_owned(),
        raw_output,
    })
}

fn result_from_progress(
    progress: &CloneProgress,
    phase: RunPhase,
    success: bool,
    elapsed: Duration,
    final_message: String,
    raw_output: Vec<String>,
    verify_requested: bool,
    verify_completed: bool,
) -> CloneResult {
    CloneResult {
        phase,
        success,
        bytes_copied: progress.bytes_copied,
        elapsed_secs: elapsed.as_secs(),
        average_speed: average_speed(progress.bytes_copied, elapsed),
        final_message,
        verify_requested,
        verify_completed,
        raw_output,
    }
}

fn clear_running_flag(app: &AppHandle) {
    if let Some(state) = app.try_state::<crate::CloneRunState>() {
        if let Ok(mut running) = state.running.lock() {
            *running = false;
        }
        if let Ok(mut active_pid) = state.active_pid.lock() {
            *active_pid = None;
        }
        state
            .cancel_requested
            .store(false, std::sync::atomic::Ordering::SeqCst);
    }
}

fn cancellation_requested(app: &AppHandle) -> bool {
    app.try_state::<crate::CloneRunState>()
        .map(|state| {
            state
                .cancel_requested
                .load(std::sync::atomic::Ordering::SeqCst)
        })
        .unwrap_or(false)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct ParsedProgress {
    bytes_copied: u64,
    speed_bytes_per_sec: Option<u64>,
}

fn parse_progress_line(line: &str) -> Option<ParsedProgress> {
    let bytes_section = line.split_whitespace().next()?;
    let bytes_copied = bytes_section.replace(',', "").parse().ok()?;

    let speed_segment = line.rsplit(", ").next()?;
    let speed_bytes_per_sec = parse_speed(speed_segment);

    Some(ParsedProgress {
        bytes_copied,
        speed_bytes_per_sec,
    })
}

fn parse_speed(segment: &str) -> Option<u64> {
    let mut parts = segment.split_whitespace();
    let raw_value = parts.next()?.replace(',', ".");
    let unit = parts.next()?;

    let value: f64 = raw_value.parse().ok()?;
    let multiplier = match unit {
        "B/s" => 1.0,
        "kB/s" => 1_000.0,
        "MB/s" => 1_000_000.0,
        "GB/s" => 1_000_000_000.0,
        "TB/s" => 1_000_000_000_000.0,
        "KiB/s" => 1024.0,
        "MiB/s" => 1024.0 * 1024.0,
        "GiB/s" => 1024.0 * 1024.0 * 1024.0,
        _ => return None,
    };

    Some((value * multiplier) as u64)
}

fn compute_percent(bytes_copied: u64, total_bytes: u64) -> f32 {
    if total_bytes == 0 {
        0.0
    } else {
        (bytes_copied as f32 / total_bytes as f32).clamp(0.0, 1.0)
    }
}

fn compute_eta(bytes_copied: u64, total_bytes: u64, speed: Option<u64>) -> Option<Duration> {
    let speed = speed?;
    if bytes_copied == 0 || total_bytes <= bytes_copied || speed == 0 {
        return None;
    }

    let remaining = total_bytes - bytes_copied;
    Some(Duration::from_secs(remaining / speed))
}

fn average_speed(bytes_copied: u64, elapsed: Duration) -> Option<u64> {
    if bytes_copied == 0 || elapsed.is_zero() {
        None
    } else {
        Some((bytes_copied as f64 / elapsed.as_secs_f64()) as u64)
    }
}

#[cfg(test)]
mod tests {
    use std::io::Cursor;

    #[test]
    fn rejects_truncated_verification_source() {
        assert!(
            super::verify_readers(
                Cursor::new([1]),
                Cursor::new([1]),
                2,
                vec![],
                || false,
                |_| {}
            )
            .is_err()
        );
    }

    #[test]
    fn counts_only_rescued_ranges() {
        assert_eq!(
            super::recovered_bytes("# map\n0x0 + 1\n0x0 0x100 +\n0x100 0x400 -\n0x500 0x200 +"),
            768
        );
    }

    #[test]
    fn parses_standard_dd_progress_line() {
        let parsed =
            super::parse_progress_line("1048576 bytes (1.0 MB, 1.0 MiB) copied, 1.234 s, 850 kB/s")
                .unwrap();

        assert_eq!(parsed.bytes_copied, 1_048_576);
        assert_eq!(parsed.speed_bytes_per_sec, Some(850_000));
    }

    #[test]
    fn ignores_non_progress_output() {
        assert!(super::parse_progress_line("dd: failed to open '/dev/sdb'").is_none());
    }

    #[test]
    fn reads_carriage_return_delimited_progress_records() {
        let mut reader = Cursor::new(
            b"1048576 bytes (1.0 MB, 1.0 MiB) copied, 1.0 s, 1.0 MB/s\r2097152 bytes (2.1 MB, 2.0 MiB) copied, 2.0 s, 1.0 MB/s\n"
                .to_vec(),
        );

        let first = super::read_progress_record(&mut reader)
            .unwrap()
            .expect("expected first record");
        let second = super::read_progress_record(&mut reader)
            .unwrap()
            .expect("expected second record");
        let end = super::read_progress_record(&mut reader).unwrap();

        assert!(first.starts_with("1048576 bytes"));
        assert!(second.starts_with("2097152 bytes"));
        assert!(end.is_none());
    }

    #[test]
    fn computes_eta_from_progress() {
        let eta = super::compute_eta(500, 1000, Some(100)).unwrap();
        assert_eq!(eta.as_secs(), 5);
    }

    #[test]
    fn verification_succeeds_for_matching_streams() {
        let source = Cursor::new(vec![1_u8, 2, 3, 4, 5, 6]);
        let target = Cursor::new(vec![1_u8, 2, 3, 4, 5, 6]);

        let result = super::verify_readers(source, target, 6, Vec::new(), || false, |_| {});
        assert!(result.is_ok());
    }

    #[test]
    fn verification_fails_on_mismatch() {
        let source = Cursor::new(vec![1_u8, 2, 3, 4, 5, 6]);
        let target = Cursor::new(vec![1_u8, 2, 9, 4, 5, 6]);

        let result = super::verify_readers(source, target, 6, Vec::new(), || false, |_| {});
        assert!(result.is_err());
    }
}
