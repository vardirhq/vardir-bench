use std::io::ErrorKind;
use std::process::Command;

pub fn run_command_timeout(program: &str, args: &[&str], timeout_secs: u64) -> Result<std::process::Output, String> {
  run_command_timeout_with_env(program, args, timeout_secs, &[])
}

pub fn run_command_timeout_with_env(
  program: &str,
  args: &[&str],
  timeout_secs: u64,
  envs: &[(&str, &str)],
) -> Result<std::process::Output, String> {
  let mut timeout_cmd = Command::new("timeout");
  timeout_cmd
    .arg(format!("{timeout_secs}s"))
    .arg(program)
    .args(args);
  for (key, value) in envs {
    timeout_cmd.env(key, value);
  }
  let output = timeout_cmd.output();

  match output {
    Ok(v) => {
      if v.status.code() == Some(124) {
        Err(format!("Command timed out after {timeout_secs}s: {program} {}", args.join(" ")))
      } else {
        Ok(v)
      }
    }
    Err(e) if e.kind() == ErrorKind::NotFound => {
      let mut cmd = Command::new(program);
      cmd.args(args);
      for (key, value) in envs {
        cmd.env(key, value);
      }
      cmd.output().map_err(|err| format!("Failed to run {program}: {err}"))
    }
    Err(e) => Err(format!("Failed to run timeout: {e}")),
  }
}

pub fn normalize_command_output(stdout: &[u8], stderr: &[u8]) -> String {
  let stdout = String::from_utf8_lossy(stdout).trim().to_string();
  let stderr = String::from_utf8_lossy(stderr).trim().to_string();
  match (stdout.is_empty(), stderr.is_empty()) {
    (false, false) => format!("{stdout}\n{stderr}"),
    (false, true) => stdout,
    (true, false) => stderr,
    (true, true) => String::new(),
  }
}

pub fn redact_secret(text: &str, secret: &str) -> String {
  if secret.is_empty() {
    return text.to_string();
  }
  text.replace(secret, "[REDACTED]")
}

pub fn first_non_empty_line(text: &str) -> Option<String> {
  text.lines().find_map(|line| {
    let trimmed = line.trim();
    if trimmed.is_empty() {
      None
    } else {
      Some(trimmed.to_string())
    }
  })
}
