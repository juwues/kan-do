package io.github.jaylouiz.kando

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import android.webkit.JavascriptInterface
import android.webkit.WebView
import java.io.File

class MainActivity : TauriActivity() {
  // No `enableEdgeToEdge()` (the template calls it): the web page reserves no room for the status bar, and the
  // Boox runs Android 12, where the system bar then stays opaque above the page.
  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    // The data folder lives on shared storage so Syncthing can sync it (docs/features/android-boox-spike.md): the page
    // asks for "All files access" and creates the folder through this bridge; Rust then uses plain `std::fs`.
    webView.addJavascriptInterface(StorageBridge(), "KandoAndroid")
  }

  private inner class StorageBridge {
    @JavascriptInterface
    fun hasAllFilesAccess(): Boolean = Build.VERSION.SDK_INT < Build.VERSION_CODES.R || Environment.isExternalStorageManager()

    /** Opens the system page where the user switches "All files access" on for this app. */
    @JavascriptInterface
    fun requestAllFilesAccess() {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
      val intent = Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:$packageName"))
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      startActivity(intent)
    }

    @JavascriptInterface
    fun ensureFolder(path: String): Boolean {
      val dir = File(path)
      return dir.isDirectory || dir.mkdirs()
    }
  }
}
