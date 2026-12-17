// The data folder outside the app container on iOS (#1338).
//
// tauri-plugin-dialog has no folder pick on iOS, and a folder outside the app's sandbox (iCloud Drive, a Syncthing
// app's folder in Files) can only be read and written while its security-scoped access is open. This class owns the
// Apple side of that: the Files folder picker, the bookmark that brings the folder back on the next launch, and the
// download of a data file iCloud has offloaded. Rust (src-tauri/src/ios_folder.rs) calls it through the Objective-C
// runtime, the same way as `KandoGlassBar`: the crate is also built as a cdylib and cannot link a symbol only the app
// binary defines. The access opened here stays open for the whole session; Rust reads and writes the folder with
// plain file calls (`data_file.rs`).

import UIKit
import UniformTypeIdentifiers

/// One answer: a folder (with its bookmark) or an error. `nil` from the picker means cancelled.
@objc(KandoPickedFolder)
public final class KandoPickedFolder: NSObject {
  /// The folder's path, usable by Rust while the access is open.
  @objc public let path: String?
  /// The bookmark to store (a pick), or a fresh one made from the resolved folder (a resolve); nil when it failed.
  @objc public let bookmark: Data?
  /// A resolve only: the system marked the stored bookmark stale (the folder moved or was renamed).
  @objc public let stale: Bool
  /// Why the pick or the resolve failed; nil on success.
  @objc public let error: String?

  init(path: String?, bookmark: Data?, error: String?, stale: Bool = false) {
    self.path = path
    self.bookmark = bookmark
    self.error = error
    self.stale = stale
  }
}

@objc(KandoFolderAccess)
public final class KandoFolderAccess: NSObject, UIDocumentPickerDelegate {
  /// The picker's delegate is weak: the open pick holds itself here until it answers.
  private static var active: KandoFolderAccess?
  private let completion: (KandoPickedFolder?) -> Void

  private init(completion: @escaping (KandoPickedFolder?) -> Void) {
    self.completion = completion
  }

  /// Presents the Files folder picker. Calls `completion` once, on the main thread: nil when cancelled.
  @objc(pickWithCompletion:)
  public static func pick(completion: @escaping (KandoPickedFolder?) -> Void) {
    DispatchQueue.main.async {
      guard let presenter = topViewController() else {
        completion(KandoPickedFolder(path: nil, bookmark: nil, error: "no window to present the folder picker"))
        return
      }
      // A pick still open (a double tap) is answered as cancelled; the new one takes over.
      active?.completion(nil)
      let picker = UIDocumentPickerViewController(forOpeningContentTypes: [UTType.folder])
      picker.allowsMultipleSelection = false
      let delegate = KandoFolderAccess(completion: completion)
      active = delegate
      picker.delegate = delegate
      presenter.present(picker, animated: true)
    }
  }

  public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    finish(urls.first)
  }

  public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
    finish(nil)
  }

  private func finish(_ url: URL?) {
    guard KandoFolderAccess.active === self else { return }
    KandoFolderAccess.active = nil
    guard let url else {
      completion(nil)
      return
    }
    // Returns false for a folder inside the app's own container, which needs no access; the bookmark works either way.
    _ = url.startAccessingSecurityScopedResource()
    do {
      let bookmark = try url.bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil)
      completion(KandoPickedFolder(path: url.path, bookmark: bookmark, error: nil))
    } catch {
      completion(KandoPickedFolder(path: url.path, bookmark: nil, error: error.localizedDescription))
    }
  }

  /// Resolves a stored bookmark and opens the folder's access. A moved or renamed folder still resolves; the answer
  /// carries a fresh bookmark, which Rust stores when the bookmark was stale or the folder is at a new path (so the
  /// stored bookmark's path stays current). Safe off the main thread.
  @objc(resolveBookmark:)
  public static func resolve(_ bookmark: Data) -> KandoPickedFolder {
    var stale = false
    let url: URL
    do {
      url = try URL(resolvingBookmarkData: bookmark, options: [], relativeTo: nil, bookmarkDataIsStale: &stale)
    } catch {
      return KandoPickedFolder(path: nil, bookmark: nil, error: error.localizedDescription)
    }
    _ = url.startAccessingSecurityScopedResource()
    let fresh = try? url.bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil)
    return KandoPickedFolder(path: url.path, bookmark: fresh, error: nil, stale: stale)
  }

  /// Asks iCloud to download a file it has offloaded (the data file reads as unreachable until it is there).
  @objc(startDownloadAt:)
  public static func startDownload(_ path: String) {
    try? FileManager.default.startDownloadingUbiquitousItem(at: URL(fileURLWithPath: path))
  }

  private static func topViewController() -> UIViewController? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let window = scenes.flatMap(\.windows).first { $0.isKeyWindow } ?? scenes.first?.windows.first
    var top = window?.rootViewController
    while let presented = top?.presentedViewController {
      top = presented
    }
    return top
  }
}
