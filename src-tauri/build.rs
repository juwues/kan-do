use std::path::{Path, PathBuf};
use std::process::Command;

// The prompt's data model and its Swift generator, shared with the lib's tests (#1104).
#[path = "src/ai_prompt.rs"]
#[allow(dead_code)]
mod ai_prompt;

fn main() {
  let prompt_swift = subtask_split_prompt();
  apple_intelligence(&prompt_swift);
  live_activity();
  tauri_build::build()
}

/// The "Unterteilen" prompt (#1104): reads `ai/prompts/subtask-split.json` on every target and writes its Swift source
/// into `OUT_DIR` (the lib's test holds the two together), and hands the version to Rust as `KD_AI_PROMPT_VERSION`, so
/// the eval runner prints the version compiled into this build. A broken file stops the build with the reason.
fn subtask_split_prompt() -> PathBuf {
  let path = Path::new(&std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR")).join(ai_prompt::PROMPT_FILE);
  println!("cargo:rerun-if-changed={}", path.display());
  println!("cargo:rerun-if-changed=src/ai_prompt.rs");
  let json = std::fs::read_to_string(&path).unwrap_or_else(|error| panic!("read {}: {error}", path.display()));
  let prompt = ai_prompt::parse(&json).unwrap_or_else(|error| panic!("{error}"));
  let swift = PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR")).join(ai_prompt::SWIFT_FILE);
  std::fs::write(&swift, ai_prompt::swift_source(&prompt)).unwrap_or_else(|error| panic!("write {}: {error}", swift.display()));
  println!("cargo:rustc-env=KD_AI_PROMPT_VERSION={}", prompt.version);
  swift
}

/// Apple Intelligence bridge (#948, D1): compiles `swift/AppleIntelligence.swift` into a static library and links it,
/// but only on macOS and only when the active SDK has `FoundationModels.framework` (Xcode 26 or newer). Without it
/// nothing is compiled and `src/apple_intelligence.rs` builds its stub, which answers "unavailable": an older Xcode
/// (or a CI runner) still builds the app, without the feature. The framework is weak-linked, so the app still starts
/// on a macOS without it. The prompt's literals come from `prompt_swift`, generated from the prompt file (#1104).
fn apple_intelligence(prompt_swift: &Path) {
  println!("cargo::rustc-check-cfg=cfg(kd_foundation_models)");
  println!("cargo:rerun-if-changed=swift/AppleIntelligence.swift");
  println!("cargo:rerun-if-env-changed=KANDO_NO_APPLE_INTELLIGENCE");
  println!("cargo:rerun-if-env-changed=DEVELOPER_DIR");

  if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("macos") {
    return;
  }
  if std::env::var_os("KANDO_NO_APPLE_INTELLIGENCE").is_some() {
    println!("cargo:warning=Apple Intelligence bridge skipped (KANDO_NO_APPLE_INTELLIGENCE)");
    return;
  }
  let Some(sdk) = xcrun(&["--sdk", "macosx", "--show-sdk-path"]) else {
    println!("cargo:warning=Apple Intelligence bridge skipped: no macOS SDK (xcrun)");
    return;
  };
  if !Path::new(&sdk).join("System/Library/Frameworks/FoundationModels.framework").exists() {
    println!("cargo:warning=Apple Intelligence bridge skipped: the macOS SDK has no FoundationModels (Xcode 26 or newer needed)");
    return;
  }
  let Some(swiftc) = xcrun(&["--find", "swiftc"]) else {
    println!("cargo:warning=Apple Intelligence bridge skipped: no swiftc");
    return;
  };

  // macOS 27's `LanguageModelError` (#1104): only an SDK that declares it may name it, an older Xcode still builds.
  let language_model_error = sdk_declares(&sdk, "enum LanguageModelError");

  let out_dir = PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR"));
  let library = out_dir.join("libkando_apple_intelligence.a");
  let arch = match std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
    Ok("x86_64") => "x86_64",
    _ => "arm64",
  };
  let mut swift = Command::new(&swiftc);
  if language_model_error {
    swift.args(["-D", "KD_LANGUAGE_MODEL_ERROR"]);
  }
  let status = swift
    .args([
      "-emit-library",
      "-static",
      "-parse-as-library",
      "-O",
      "-module-name",
      "KandoAppleIntelligence",
      "-target",
      &format!("{arch}-apple-macos12.0"),
      "-sdk",
      &sdk,
      // Weak link, not the autolinked strong one: the app must start where the framework does not exist.
      "-Xfrontend",
      "-disable-autolink-framework",
      "-Xfrontend",
      "FoundationModels",
      "swift/AppleIntelligence.swift",
    ])
    .arg(prompt_swift)
    .arg("-o")
    .arg(&library)
    .status()
    .expect("run swiftc");
  if !status.success() {
    panic!("swiftc failed to build swift/AppleIntelligence.swift with the generated {}", ai_prompt::SWIFT_FILE);
  }

  // The Swift runtime: the OS copy (`/usr/lib/swift`) and the toolchain's back-deployment shims.
  let toolchain_lib = Path::new(&swiftc).parent().and_then(Path::parent).map(|usr| usr.join("lib/swift/macosx"));
  println!("cargo:rustc-link-search=native={}", out_dir.display());
  println!("cargo:rustc-link-lib=static=kando_apple_intelligence");
  println!("cargo:rustc-link-search=native=/usr/lib/swift");
  if let Some(dir) = toolchain_lib {
    println!("cargo:rustc-link-search=native={}", dir.display());
  }
  println!("cargo:rustc-link-search=framework={sdk}/System/Library/Frameworks");
  println!("cargo:rustc-link-arg=-Wl,-weak_framework,FoundationModels");
  println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
  println!("cargo:rustc-cfg=kd_foundation_models");
}

/// The focus timer's Live Activity (ADR 026): compiles the app's side (`live-activity/Bridge.swift`) into a static library,
/// only on macOS and only when the active SDK is 27.3 or newer (Xcode 27.3). Without it `src/live_activity.rs` builds its
/// stub, which answers "unsupported", and the app shows its own pill window. The frameworks are weak-linked. The extension
/// that draws the activity is a separate bundle: `scripts/live-activity.mjs`, run before every bundling.
fn live_activity() {
  println!("cargo::rustc-check-cfg=cfg(kd_live_activity)");
  println!("cargo:rerun-if-changed=live-activity/Bridge.swift");
  println!("cargo:rerun-if-changed=live-activity/Shared.swift");
  println!("cargo:rerun-if-env-changed=KANDO_NO_LIVE_ACTIVITY");
  println!("cargo:rerun-if-env-changed=DEVELOPER_DIR");
  if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("macos") || std::env::var_os("KANDO_NO_LIVE_ACTIVITY").is_some() {
    return;
  }
  let sdk = xcrun(&["--sdk", "macosx", "--show-sdk-path"]);
  let version = xcrun(&["--sdk", "macosx", "--show-sdk-version"]).unwrap_or_default();
  let (Some(sdk), Some(swiftc), true) = (sdk, xcrun(&["--find", "swiftc"]), at_least(&version, (27, 3))) else {
    println!("cargo:warning=Live Activity skipped: the macOS SDK is {version}, 27.3 or newer (Xcode 27.3) needed");
    return;
  };

  let out_dir = PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR"));
  let library = out_dir.join("libkando_live_activity.a");
  let arch = match std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
    Ok("x86_64") => "x86_64",
    _ => "arm64",
  };
  let mut swift = Command::new(&swiftc);
  swift.args(["-emit-library", "-static", "-parse-as-library", "-O", "-wmo", "-swift-version", "5", "-module-name", "KandoLiveActivity"]);
  swift.args(["-target", &format!("{arch}-apple-macos12.0"), "-sdk", &sdk]);
  for framework in LIVE_ACTIVITY_FRAMEWORKS {
    swift.args(["-Xfrontend", "-disable-autolink-framework", "-Xfrontend", framework]);
    println!("cargo:rustc-link-arg=-Wl,-weak_framework,{framework}");
  }
  let status = swift
    .args(["live-activity/Shared.swift", "live-activity/Bridge.swift", "-o"])
    .arg(&library)
    .status()
    .expect("run swiftc");
  if !status.success() {
    panic!("swiftc failed to build live-activity/Bridge.swift");
  }

  let toolchain_lib = Path::new(&swiftc).parent().and_then(Path::parent).map(|usr| usr.join("lib/swift/macosx"));
  println!("cargo:rustc-link-search=native={}", out_dir.display());
  println!("cargo:rustc-link-lib=static=kando_live_activity");
  println!("cargo:rustc-link-search=native=/usr/lib/swift");
  if let Some(dir) = toolchain_lib {
    println!("cargo:rustc-link-search=native={}", dir.display());
  }
  println!("cargo:rustc-link-search=framework={sdk}/System/Library/Frameworks");
  println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
  println!("cargo:rustc-cfg=kd_live_activity");
}

const LIVE_ACTIVITY_FRAMEWORKS: [&str; 2] = ["ActivityKit", "AppIntents"];

/// Whether an SDK version like `27.3` or `27.3.1` is `wanted` or newer.
fn at_least(version: &str, wanted: (u32, u32)) -> bool {
  let mut parts = version.trim().split('.').map(|part| part.parse::<u32>().unwrap_or(0));
  (parts.next().unwrap_or(0), parts.next().unwrap_or(0)) >= wanted
}

/// Whether a Swift interface of the SDK's `FoundationModels` contains `declaration`.
fn sdk_declares(sdk: &str, declaration: &str) -> bool {
  let modules = Path::new(sdk).join("System/Library/Frameworks/FoundationModels.framework/Modules/FoundationModels.swiftmodule");
  let Ok(entries) = std::fs::read_dir(modules) else {
    return false;
  };
  entries.flatten().any(|entry| {
    entry.path().extension().is_some_and(|ext| ext == "swiftinterface")
      && std::fs::read_to_string(entry.path()).is_ok_and(|text| text.contains(declaration))
  })
}

fn xcrun(args: &[&str]) -> Option<String> {
  let output = Command::new("xcrun").args(args).output().ok()?;
  if !output.status.success() {
    return None;
  }
  let text = String::from_utf8(output.stdout).ok()?.trim().to_string();
  (!text.is_empty()).then_some(text)
}
