//! On-device eval runner for "Unterteilen" (#1104): runs the app's exact request path (the Swift library `build.rs`
//! links, `request_text`, `request_locale`, `clean_steps`, `SUGGEST_TIMEOUT`, all through
//! `apple_intelligence::suggest_attempt`) over JSONL cases. A cargo example, so it is never bundled with the app.
//!
//! ```text
//! cd src-tauri && cargo run --quiet --example ai_eval -- --repeat 3 < cases.jsonl > results.jsonl
//! ```
//!
//! Input, one JSON object per line: `id` (string), `title` (string), `note` (string or null, optional), `locale`
//! (`de` or `en`, optional; anything else asks in German like the app). Other fields are ignored.
//! Output, one line per attempt: `id`, `attempt` (1-based), `raw_steps` (the model's steps or null), `steps` (cleaned,
//! as the app adds them; empty on an error), `status` (`ok` or the app's error name), `error_detail` (the bridge's
//! text, e.g. `guardrail:LanguageModelError.guardrailViolation`, or null), `latency_ms`, `prompt_version`, `os_build`.
//! The contract is documented in `docs/ai/README.md`; the Python bench (#1105) reads it.
//!
//! Exit codes: 0 done, 1 no Apple Intelligence on this Mac (or no bridge in this build), 2 bad arguments or input.

use std::io::{BufRead, Write};
use std::process::ExitCode;
use std::time::Instant;

use app_lib::apple_intelligence::{self, Availability, PROMPT_VERSION};
use serde::Deserialize;
use serde_json::json;

const USAGE: &str = "usage: cargo run --example ai_eval -- [--repeat N] < cases.jsonl > results.jsonl";

#[derive(Debug, Deserialize)]
struct Case {
  id: String,
  title: String,
  #[serde(default)]
  note: Option<String>,
  #[serde(default)]
  locale: Option<String>,
}

fn main() -> ExitCode {
  let repeat = match parse_repeat(std::env::args().skip(1)) {
    Ok(Some(repeat)) => repeat,
    Ok(None) => {
      println!("{USAGE}");
      return ExitCode::SUCCESS;
    }
    Err(message) => {
      eprintln!("ai_eval: {message}\n{USAGE}");
      return ExitCode::from(2);
    }
  };

  // Read every case first: a broken line stops the run before the model is asked anything.
  let cases = match read_cases(std::io::stdin().lock()) {
    Ok(cases) => cases,
    Err(message) => {
      eprintln!("ai_eval: {message}");
      return ExitCode::from(2);
    }
  };

  let availability = apple_intelligence::ai_subtasks_available();
  if availability != Availability::Available {
    eprintln!("ai_eval: {}", unavailable_message(availability));
    return ExitCode::from(1);
  }

  let os_build = os_build();
  let runtime = tokio::runtime::Builder::new_multi_thread().enable_time().build().expect("tokio runtime");
  let mut out = std::io::stdout().lock();
  for case in &cases {
    for attempt in 1..=repeat {
      let started = Instant::now();
      let result = runtime.block_on(apple_intelligence::suggest_attempt(&case.title, case.note.as_deref(), case.locale.as_deref()));
      let latency_ms = started.elapsed().as_millis() as u64;
      let (steps, status) = match &result.result {
        Ok(steps) => (steps.clone(), "ok".to_string()),
        Err(error) => (Vec::new(), serde_json::to_value(error).ok().and_then(|v| v.as_str().map(String::from)).unwrap_or_default()),
      };
      let line = json!({
        "id": case.id,
        "attempt": attempt,
        "raw_steps": result.raw_steps,
        "steps": steps,
        "status": status,
        "error_detail": result.detail,
        "latency_ms": latency_ms,
        "prompt_version": PROMPT_VERSION,
        "os_build": os_build,
      });
      // One flushed line per attempt, so a reader can follow a long run.
      if writeln!(out, "{line}").and_then(|()| out.flush()).is_err() {
        return ExitCode::from(2);
      }
    }
  }
  ExitCode::SUCCESS
}

/// `--repeat N` / `--repeat=N` (default 3, at least 1); `None` for `--help`.
fn parse_repeat(mut args: impl Iterator<Item = String>) -> Result<Option<u32>, String> {
  let mut repeat = 3;
  while let Some(arg) = args.next() {
    let value = match arg.as_str() {
      "-h" | "--help" => return Ok(None),
      "--repeat" => args.next().ok_or("--repeat needs a number")?,
      other => match other.strip_prefix("--repeat=") {
        Some(value) => value.to_string(),
        None => return Err(format!("unknown argument {other:?}")),
      },
    };
    repeat = value.parse::<u32>().ok().filter(|n| *n >= 1).ok_or(format!("--repeat wants a whole number of at least 1, got {value:?}"))?;
  }
  Ok(Some(repeat))
}

/// Every non-blank line as a case; the first broken one names its line number.
fn read_cases(input: impl BufRead) -> Result<Vec<Case>, String> {
  let mut cases = Vec::new();
  for (index, line) in input.lines().enumerate() {
    let line = line.map_err(|error| format!("stdin line {}: {error}", index + 1))?;
    if line.trim().is_empty() {
      continue;
    }
    let case = serde_json::from_str::<Case>(&line).map_err(|error| format!("stdin line {}: not a case ({error})", index + 1))?;
    cases.push(case);
  }
  Ok(cases)
}

fn unavailable_message(availability: Availability) -> String {
  if !apple_intelligence::BRIDGE {
    return "this build has no Apple Intelligence bridge (not macOS, no FoundationModels in the SDK: Xcode 26 or newer needed, or KANDO_NO_APPLE_INTELLIGENCE is set)".into();
  }
  let reason = match availability {
    Availability::DeviceNotEligible => "this Mac cannot run Apple Intelligence",
    Availability::NotEnabled => "Apple Intelligence is switched off (System Settings > Apple Intelligence & Siri)",
    Availability::ModelNotReady => "the model is not ready yet (still downloading?); try again later",
    Availability::Unsupported => "this macOS has no Foundation Models (macOS 26 or newer needed)",
    Availability::Unknown | Availability::Available => "the model's state is unknown",
  };
  format!("Apple Intelligence is not available: {reason}")
}

/// The macOS build (`sw_vers -buildVersion`, e.g. `27A5218g`): the model changes with the OS and cannot be pinned.
fn os_build() -> String {
  std::process::Command::new("sw_vers")
    .arg("-buildVersion")
    .output()
    .ok()
    .filter(|output| output.status.success())
    .and_then(|output| String::from_utf8(output.stdout).ok())
    .map(|text| text.trim().to_string())
    .filter(|text| !text.is_empty())
    .unwrap_or_else(|| "unknown".into())
}

#[cfg(test)]
mod tests {
  use super::*;

  fn args(items: &[&str]) -> impl Iterator<Item = String> {
    items.iter().map(|item| item.to_string()).collect::<Vec<_>>().into_iter()
  }

  #[test]
  fn repeat_defaults_to_three_and_refuses_bad_values() {
    assert_eq!(parse_repeat(args(&[])), Ok(Some(3)));
    assert_eq!(parse_repeat(args(&["--repeat", "5"])), Ok(Some(5)));
    assert_eq!(parse_repeat(args(&["--repeat=1"])), Ok(Some(1)));
    assert_eq!(parse_repeat(args(&["--help"])), Ok(None));
    for bad in [&["--repeat"][..], &["--repeat", "0"], &["--repeat", "x"], &["--repeats", "2"]] {
      assert!(parse_repeat(args(bad)).is_err(), "accepted {bad:?}");
    }
  }

  #[test]
  fn cases_skip_blank_lines_and_name_the_broken_one() {
    let input = "{\"id\":\"a\",\"title\":\"Steuer\",\"note\":null,\"locale\":\"de\",\"expected\":1}\n\n{\"id\":\"b\",\"title\":\"Garage\"}\n";
    let cases = read_cases(input.as_bytes()).unwrap();
    assert_eq!(cases.len(), 2);
    assert_eq!((cases[1].id.as_str(), cases[1].note.as_deref(), cases[1].locale.as_deref()), ("b", None, None));
    let error = read_cases("{\"id\":\"a\",\"title\":\"x\"}\n{\"id\":\"b\"}\n".as_bytes()).unwrap_err();
    assert!(error.starts_with("stdin line 2:"), "{error}");
  }
}
