//! Apple Intelligence bridge (#948): "Unterteilen" in the carried-over question asks the on-device model for a few
//! small steps of a task, which the web side adds as sub tasks.
//!
//! Foundation Models has a Swift API only, so `build.rs` compiles `swift/AppleIntelligence.swift` into a static
//! library when the macOS SDK has the framework and sets `cfg(kd_foundation_models)` (issue #948, D1). Without it
//! (another OS, an older Xcode, `KANDO_NO_APPLE_INTELLIGENCE`) the same commands exist and answer "unavailable".
//!
//! - `ai_subtasks_available` reads the model's state; it never blocks and never prompts.
//! - `ai_subtasks_suggest` sends one request with the task's title and note and answers the step titles (trimmed,
//!   empty and repeated ones dropped, at most [`MAX_STEPS`]) or a fixed typed error. It gives up after
//!   [`SUGGEST_TIMEOUT`] (`timeout`).
//!
//! The answer is never written anywhere here: the web side adds the rows through its one sub task writer.
//!
//! The prompt itself is data (#1104): `ai/prompts/subtask-split.json`, compiled into the Swift library by `build.rs`
//! ([`PROMPT_VERSION`]). The eval runner `examples/ai_eval.rs` calls [`suggest_attempt`], the same path as the app's
//! command, and prints what the app drops: the raw steps and the error's detail.

use std::time::Duration;

use serde::Serialize;

/// The longest a suggestion may take before the command answers `timeout`.
pub const SUGGEST_TIMEOUT: Duration = Duration::from_secs(30);
/// The most steps the command answers (the model is asked for 3 to 7).
pub const MAX_STEPS: usize = 7;
/// The note is cut to this many characters before it reaches the model.
pub const MAX_NOTE_CHARS: usize = 1000;
/// A title longer than this is cut too (the model's context is small).
pub const MAX_TITLE_CHARS: usize = 300;
/// The version of `ai/prompts/subtask-split.json` compiled into this build (set by `build.rs`).
pub const PROMPT_VERSION: &str = env!("KD_AI_PROMPT_VERSION");
/// Whether this build has the Swift bridge (else every request answers `unavailable`).
pub const BRIDGE: bool = cfg!(kd_foundation_models);

/// The model's state. Mirrors `AppleIntelligenceAvailability` in `lib/appleIntelligence.ts`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Availability {
  Available,
  DeviceNotEligible,
  NotEnabled,
  ModelNotReady,
  /// The OS has no Foundation Models, or this build has no bridge.
  Unsupported,
  Unknown,
}

impl Availability {
  #[cfg_attr(not(kd_foundation_models), allow(dead_code))]
  fn from_code(code: i32) -> Self {
    match code {
      1 => Self::Available,
      2 => Self::DeviceNotEligible,
      3 => Self::NotEnabled,
      4 => Self::ModelNotReady,
      5 => Self::Unsupported,
      _ => Self::Unknown,
    }
  }
}

/// The typed errors of `ai_subtasks_suggest`. Mirrors `AppleIntelligenceErrorName` in `lib/appleIntelligence.ts`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum SuggestError {
  /// No model here (not eligible, switched off, not ready, no bridge).
  Unavailable,
  /// The model refused the task (guardrail).
  Guardrail,
  Timeout,
  /// The model answered no usable step.
  Empty,
  InvalidRequest,
  Failed,
}

/// The step titles a raw model answer gives: trimmed, list marks and one closing full stop cut (the model writes
/// sentences, a sub task is a title), empty and repeated ones (ignoring case) left out, at most [`MAX_STEPS`].
pub fn clean_steps(raw: &[String]) -> Vec<String> {
  let mut seen = std::collections::HashSet::new();
  let mut steps = Vec::new();
  for entry in raw {
    let title = entry
      .trim()
      .trim_start_matches(|c: char| c == '-' || c == '*' || c == '•' || c.is_whitespace())
      .trim();
    let title = title.strip_suffix('.').filter(|rest| !rest.ends_with('.')).unwrap_or(title).trim_end();
    if title.is_empty() || !seen.insert(title.to_lowercase()) {
      continue;
    }
    steps.push(title.to_string());
    if steps.len() == MAX_STEPS {
      break;
    }
  }
  steps
}

/// One request's outcome as the bridge hands it over (#1104): what the app answers ([`Attempt::result`]) plus what
/// only the eval runner prints, the model's raw steps and the error's detail.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Attempt {
  /// The steps as the model answered them, before [`clean_steps`]; `None` when it answered none.
  pub raw_steps: Option<Vec<String>>,
  pub result: Result<Vec<String>, SuggestError>,
  /// The callback's text for an error (`guardrail:LanguageModelError.guardrailViolation`), else `None`.
  pub detail: Option<String>,
}

impl Attempt {
  fn error(error: SuggestError) -> Self {
    Self { raw_steps: None, result: Err(error), detail: None }
  }
}

/// The one status mapping of the bridge's callback, for app and runner alike: status 0 carries a JSON array of steps,
/// cleaned here; 1 is `unavailable`, 2 `guardrail`, anything else `failed`, each with the callback's text as detail.
pub fn attempt_from_callback(status: i32, text: &str) -> Attempt {
  let error = match status {
    0 => {
      return match serde_json::from_str::<Vec<String>>(text) {
        Ok(raw) => {
          let steps = clean_steps(&raw);
          let result = if steps.is_empty() { Err(SuggestError::Empty) } else { Ok(steps) };
          Attempt { raw_steps: Some(raw), result, detail: None }
        }
        Err(_) => Attempt { raw_steps: None, result: Err(SuggestError::Failed), detail: Some("failed:invalid-json".into()) },
      };
    }
    1 => SuggestError::Unavailable,
    2 => SuggestError::Guardrail,
    _ => SuggestError::Failed,
  };
  Attempt { raw_steps: None, result: Err(error), detail: (!text.is_empty()).then(|| text.to_string()) }
}

fn cut(text: &str, max: usize) -> String {
  text.trim().chars().take(max).collect()
}

/// The language of the request: `en` for English, else German (the app's default).
pub fn request_locale(locale: Option<&str>) -> &'static str {
  match locale {
    Some(tag) if tag.to_ascii_lowercase().starts_with("en") => "en",
    _ => "de",
  }
}

/// The text the request sends: the title (required) and the note, both cut; a NUL makes the request invalid.
pub fn request_text(title: &str, note: Option<&str>) -> Result<(String, String), SuggestError> {
  let title = cut(title, MAX_TITLE_CHARS);
  let note = cut(note.unwrap_or(""), MAX_NOTE_CHARS);
  if title.is_empty() || title.contains('\0') || note.contains('\0') {
    return Err(SuggestError::InvalidRequest);
  }
  Ok((title, note))
}

#[cfg(kd_foundation_models)]
mod bridge {
  use std::ffi::{c_char, c_void, CStr, CString};

  use tokio::sync::oneshot;

  use super::{attempt_from_callback, Attempt, SuggestError};

  type Callback = extern "C" fn(*mut c_void, i32, *const c_char);

  extern "C" {
    fn kd_ai_availability() -> i32;
    fn kd_ai_suggest(title: *const c_char, note: *const c_char, locale: *const c_char, context: *mut c_void, callback: Callback);
  }

  pub fn availability_code() -> i32 {
    // SAFETY: no arguments; the Swift side only reads the model's state.
    unsafe { kd_ai_availability() }
  }

  /// Swift calls this exactly once per request, on a thread of its own; `context` is the boxed sender.
  extern "C" fn on_answer(context: *mut c_void, status: i32, text: *const c_char) {
    if context.is_null() {
      return;
    }
    // SAFETY: `context` is the `Box<oneshot::Sender>` leaked in `suggest`, handed back exactly once.
    let sender = unsafe { Box::from_raw(context as *mut oneshot::Sender<Attempt>) };
    let body = if text.is_null() {
      String::new()
    } else {
      // SAFETY: Swift passes a NUL-terminated UTF-8 string that lives for this call.
      unsafe { CStr::from_ptr(text) }.to_string_lossy().into_owned()
    };
    // The receiver is gone after a timeout: the late answer is dropped.
    let _ = sender.send(attempt_from_callback(status, &body));
  }

  pub async fn suggest(title: &str, note: &str, locale: &str) -> Attempt {
    let (Ok(title), Ok(note), Ok(locale)) = (CString::new(title), CString::new(note), CString::new(locale)) else {
      return Attempt::error(SuggestError::InvalidRequest);
    };
    let (sender, receiver) = oneshot::channel::<Attempt>();
    let context = Box::into_raw(Box::new(sender)) as *mut c_void;
    // SAFETY: both strings live until the call returns (Swift copies them before it returns); `context` is consumed
    // by `on_answer`, which Swift calls exactly once.
    unsafe { kd_ai_suggest(title.as_ptr(), note.as_ptr(), locale.as_ptr(), context, on_answer) };
    match tokio::time::timeout(super::SUGGEST_TIMEOUT, receiver).await {
      Ok(Ok(attempt)) => attempt,
      Ok(Err(_)) => Attempt::error(SuggestError::Failed),
      Err(_) => Attempt::error(SuggestError::Timeout),
    }
  }
}

/// The model's state on this Mac.
#[tauri::command]
pub fn ai_subtasks_available() -> Availability {
  #[cfg(kd_foundation_models)]
  {
    Availability::from_code(bridge::availability_code())
  }
  #[cfg(not(kd_foundation_models))]
  {
    Availability::Unsupported
  }
}

/// Small steps for a task, suggested by the on-device model, in the app's language (`locale`: `de` or `en`).
#[tauri::command]
pub async fn ai_subtasks_suggest(title: String, note: Option<String>, locale: Option<String>) -> Result<Vec<String>, SuggestError> {
  suggest_attempt(&title, note.as_deref(), locale.as_deref()).await.result
}

/// One request the way the app sends it: the title and note cut ([`request_text`]), the locale narrowed
/// ([`request_locale`]), the answer cleaned ([`clean_steps`]), at most [`SUGGEST_TIMEOUT`]. The app's command and the
/// eval runner both call this.
pub async fn suggest_attempt(title: &str, note: Option<&str>, locale: Option<&str>) -> Attempt {
  let (title, note) = match request_text(title, note) {
    Ok(text) => text,
    Err(error) => return Attempt::error(error),
  };
  let locale = request_locale(locale);
  #[cfg(kd_foundation_models)]
  {
    bridge::suggest(&title, &note, locale).await
  }
  #[cfg(not(kd_foundation_models))]
  {
    let _ = (title, note, locale);
    Attempt::error(SuggestError::Unavailable)
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn strings(items: &[&str]) -> Vec<String> {
    items.iter().map(|item| item.to_string()).collect()
  }

  #[test]
  fn clean_steps_trims_drops_empty_and_repeated() {
    let raw = strings(&["  Unterlagen sammeln ", "", "- Formular öffnen.", "unterlagen sammeln.", "   ", "Warten..."]);
    assert_eq!(clean_steps(&raw), strings(&["Unterlagen sammeln", "Formular öffnen", "Warten..."]));
  }

  #[test]
  fn request_locale_is_english_or_german() {
    assert_eq!(request_locale(Some("en")), "en");
    assert_eq!(request_locale(Some("en-US")), "en");
    assert_eq!(request_locale(Some("de")), "de");
    assert_eq!(request_locale(Some("fr")), "de");
    assert_eq!(request_locale(None), "de");
  }

  #[test]
  fn clean_steps_keeps_at_most_seven() {
    let raw: Vec<String> = (1..=10).map(|n| format!("Schritt {n}")).collect();
    assert_eq!(clean_steps(&raw).len(), MAX_STEPS);
  }

  #[test]
  fn request_text_cuts_and_refuses_bad_input() {
    let long_note = "x".repeat(MAX_NOTE_CHARS + 50);
    let (title, note) = request_text("  Steuer  ", Some(&long_note)).unwrap();
    assert_eq!(title, "Steuer");
    assert_eq!(note.chars().count(), MAX_NOTE_CHARS);
    assert_eq!(request_text("   ", None), Err(SuggestError::InvalidRequest));
    assert_eq!(request_text("a\0b", None), Err(SuggestError::InvalidRequest));
  }

  #[test]
  fn errors_serialize_to_the_web_names() {
    assert_eq!(serde_json::to_string(&SuggestError::InvalidRequest).unwrap(), "\"invalid-request\"");
    assert_eq!(serde_json::to_string(&Availability::ModelNotReady).unwrap(), "\"model-not-ready\"");
  }

  #[test]
  fn attempt_from_callback_cleans_ok_answers_and_keeps_the_raw_steps() {
    let attempt = attempt_from_callback(0, r#"["- Unterlagen sammeln.", "unterlagen sammeln", "Formular öffnen"]"#);
    assert_eq!(attempt.raw_steps, Some(strings(&["- Unterlagen sammeln.", "unterlagen sammeln", "Formular öffnen"])));
    assert_eq!(attempt.result, Ok(strings(&["Unterlagen sammeln", "Formular öffnen"])));
    assert_eq!(attempt.detail, None);
  }

  #[test]
  fn attempt_from_callback_answers_empty_and_failed_for_unusable_answers() {
    let empty = attempt_from_callback(0, r#"["  ", "."]"#);
    assert_eq!(empty.result, Err(SuggestError::Empty));
    assert_eq!(empty.raw_steps, Some(strings(&["  ", "."])));
    let broken = attempt_from_callback(0, "not json");
    assert_eq!(broken.result, Err(SuggestError::Failed));
    assert_eq!(broken.raw_steps, None);
    assert_eq!(broken.detail.as_deref(), Some("failed:invalid-json"));
  }

  #[test]
  fn attempt_from_callback_maps_the_status_and_keeps_the_detail() {
    let cases = [
      (1, "unavailable", SuggestError::Unavailable),
      (2, "guardrail:LanguageModelError.guardrailViolation", SuggestError::Guardrail),
      (2, "guardrail:LanguageModelError.refusal", SuggestError::Guardrail),
      (3, "failed:LanguageModelError.timeout", SuggestError::Failed),
      (99, "failed:CancellationError", SuggestError::Failed),
    ];
    for (status, text, error) in cases {
      let attempt = attempt_from_callback(status, text);
      assert_eq!(attempt.result, Err(error), "status {status}");
      assert_eq!(attempt.detail.as_deref(), Some(text));
      assert_eq!(attempt.raw_steps, None);
    }
    assert_eq!(attempt_from_callback(2, "").detail, None);
  }

  #[test]
  fn suggest_attempt_refuses_bad_input_before_the_model() {
    let runtime = tokio::runtime::Builder::new_current_thread().enable_time().build().unwrap();
    let attempt = runtime.block_on(suggest_attempt("   ", None, Some("de")));
    assert_eq!(attempt, Attempt { raw_steps: None, result: Err(SuggestError::InvalidRequest), detail: None });
  }

  fn prompt_file() -> crate::ai_prompt::PromptFile {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(crate::ai_prompt::PROMPT_FILE);
    crate::ai_prompt::parse(&std::fs::read_to_string(path).unwrap()).unwrap()
  }

  /// The Swift compiled into this build is the prompt file's, and so is the version the runner prints (#1104).
  #[test]
  fn generated_swift_and_version_match_the_prompt_file() {
    let prompt = prompt_file();
    let generated = include_str!(concat!(env!("OUT_DIR"), "/SubtaskSplitPrompt.swift"));
    assert_eq!(generated, crate::ai_prompt::swift_source(&prompt), "the generated Swift is stale: rebuild");
    assert_eq!(PROMPT_VERSION, prompt.version);
    assert_eq!(MAX_STEPS, crate::ai_prompt::max_steps(&prompt) as usize, "MAX_STEPS follows the largest step range");
  }

  /// Version 1 is #948's prompt word for word, including the `@Guide`'s "in the language of the task" that contradicts
  /// the instructions (fixed through the eval loop, #1108). A prompt change bumps `version` and updates this test.
  #[test]
  fn prompt_version_1_is_the_prompt_of_948() {
    let prompt = prompt_file();
    assert_eq!(prompt.version, "1");
    assert_eq!(prompt.default_locale, "de");
    let guide = "Small, concrete steps that together complete the task, in the order they are done. Each step is a short imperative of at most eight words, in the language of the task.";
    let de = &prompt.locales["de"];
    assert_eq!(de.instructions, "Du zerlegst eine Aufgabe, die zu groß wirkt, in kleine, konkrete Schritte. Der erste Schritt ist winzig und leicht anzufangen. Schreibe jeden Schritt auf Deutsch als kurze Aufforderung, ohne Nummern, und wiederhole nicht den Titel der Aufgabe.");
    assert_eq!((de.labels.title.as_str(), de.labels.note.as_str()), ("Aufgabe", "Notiz"));
    assert_eq!((de.steps.description.as_str(), de.steps.min, de.steps.max), (guide, 3, 7));
    let en = &prompt.locales["en"];
    assert_eq!(en.instructions, "You break a task that feels too big into small, concrete steps. The first step is tiny and easy to start. Write every step in English as a short instruction, without numbers, and do not repeat the task's title.");
    assert_eq!((en.labels.title.as_str(), en.labels.note.as_str()), ("Task", "Note"));
    assert_eq!((en.steps.description.as_str(), en.steps.min, en.steps.max), (guide, 3, 7));
    assert_eq!(prompt.locales.len(), 2);
  }

  /// Calls the real model on this Mac (needs Apple Intelligence switched on): `cargo test --lib apple_intelligence -- --ignored`.
  #[cfg(kd_foundation_models)]
  #[test]
  #[ignore]
  fn real_model_suggests_steps() {
    println!("availability: {:?}", ai_subtasks_available());
    let runtime = tokio::runtime::Builder::new_multi_thread().enable_time().build().unwrap();
    for (title, locale) in [("Steuererklärung 2025 machen", "de"), ("Bewerbung schreiben", "de"), ("Clean the garage", "en")] {
      let steps = runtime.block_on(ai_subtasks_suggest(title.into(), None, Some(locale.into()))).unwrap();
      println!("{title}: {steps:?}");
      assert!((1..=MAX_STEPS).contains(&steps.len()));
    }
  }
}
