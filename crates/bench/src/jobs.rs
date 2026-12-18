//! The stick's job log, `bench-data/jobs.jsonl` next to the executable. Each
//! tool appends one line when a job finishes; the home screen lists the
//! newest. Lines carry a ticket number at most, never a customer's name.

use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
    rc::Rc,
};

use serde::{Deserialize, Serialize};
use slint::{ModelRc, SharedString, VecModel};

use crate::{Job, Status};

/// How many finished jobs the home screen lists.
const RECENT_JOBS: usize = 3;

/// One line of the log.
#[derive(Debug, Serialize, Deserialize, PartialEq)]
pub struct JobRecord {
    pub title: String,
    pub detail: String,
    pub outcome: Outcome,
    pub outcome_text: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Outcome {
    Ok,
    /// Finished, but not yet checked: shown neutral, never green.
    Pending,
    Warn,
    Failed,
}

/// "16 Dec 2026 15:40 UTC", now: the time on a job's line.
pub fn now_utc() -> String {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    profileport_flow::utc_date_time(now)
}

fn log_path(stick: &Path) -> PathBuf {
    stick.join("bench-data").join("jobs.jsonl")
}

/// Add a finished job to the log. A stick that can't be written to costs the
/// history line, not the job, so the error is only returned for the caller
/// to ignore or show.
pub fn append(stick: &Path, record: &JobRecord) -> std::io::Result<()> {
    let path = log_path(stick);
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let mut line = serde_json::to_string(record).map_err(std::io::Error::other)?;
    line.push('\n');
    OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)?
        .write_all(line.as_bytes())
}

/// The newest finished jobs first. A missing or unreadable log means no jobs;
/// a line that doesn't parse is skipped rather than hiding the rest.
fn read(stick: &Path) -> Vec<JobRecord> {
    let Ok(log) = fs::read_to_string(log_path(stick)) else {
        return Vec::new();
    };
    log.lines()
        .rev()
        .filter_map(|line| serde_json::from_str::<JobRecord>(line).ok())
        .take(RECENT_JOBS)
        .collect()
}

/// The home screen's list.
pub fn recent(stick: &Path) -> ModelRc<Job> {
    let jobs: Vec<Job> = read(stick)
        .into_iter()
        .map(|r| Job {
            title: SharedString::from(r.title),
            detail: SharedString::from(r.detail),
            outcome: match r.outcome {
                Outcome::Ok => Status::Ok,
                Outcome::Pending => Status::Idle,
                Outcome::Warn => Status::Warn,
                Outcome::Failed => Status::Danger,
            },
            outcome_text: SharedString::from(r.outcome_text),
        })
        .collect();
    ModelRc::from(Rc::new(VecModel::from(jobs)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record(title: &str) -> JobRecord {
        JobRecord {
            title: title.into(),
            detail: "1 GB".into(),
            outcome: Outcome::Ok,
            outcome_text: "Verified".into(),
        }
    }

    #[test]
    fn appended_jobs_read_back_newest_first_skipping_bad_lines() {
        let stick = tempfile::tempdir().unwrap();
        append(stick.path(), &record("first")).unwrap();
        fs::OpenOptions::new()
            .append(true)
            .open(log_path(stick.path()))
            .unwrap()
            .write_all(b"not json\n")
            .unwrap();
        append(stick.path(), &record("second")).unwrap();
        let titles: Vec<String> = read(stick.path()).into_iter().map(|r| r.title).collect();
        assert_eq!(titles, ["second", "first"]);
    }

    #[test]
    fn no_log_means_no_jobs() {
        let stick = tempfile::tempdir().unwrap();
        assert!(read(stick.path()).is_empty());
    }
}
