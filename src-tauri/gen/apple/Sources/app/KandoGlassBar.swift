// The native Liquid Glass app bar of the iOS app (#1332).
//
// The web bar (components/nav/AppNav.vue) stays the one source of layout, state, focus and the accessibility tree:
// composables/useNativeNav.ts posts its live boxes and state as JSON to the `kandoNativeNav` message handler whenever
// they change, and this layer draws the system's Liquid Glass (`UIGlassEffect`, iOS 26+) at exactly those boxes. A tap,
// or a scrub released over a place, calls back `window.__kandoNativeNav.tap(id)`, which clicks the hidden web element,
// so routing, the Mehr and view panels and the drag rules run unchanged. The layer is hidden from accessibility: the
// web elements sit at the same boxes and stay the VoiceOver and keyboard targets; it draws their focus ring.
//
// Installed from Rust (src-tauri/src/ios_glass.rs) through the Objective-C runtime: `[KandoGlassBar installOn:webView]`.
// Below iOS 26 it installs nothing and the web keeps its CSS bar (#1326).

import UIKit
import WebKit

/// Passes every touch that hits no glass through to the web view.
private final class PassthroughView: UIView {
  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    let hit = super.hitTest(point, with: event)
    return hit === self ? nil : hit
  }
}

// MARK: - The posted state (lib/nativeNav.ts `NativeNavState`)

private struct NavBox: Decodable {
  let x: CGFloat
  let y: CGFloat
  let w: CGFloat
  let h: CGFloat
  var rect: CGRect { CGRect(x: x, y: y, width: w, height: h) }
}

private struct NavPlace: Decodable {
  let id: String
  let label: String
  let icon: String
  let selected: Bool
  let box: NavBox
  let opacity: CGFloat
}

private struct NavButton: Decodable {
  let id: String
  let label: String
  let box: NavBox
  let open: Bool
  let dot: [CGFloat]?
}

private struct NavIndicator: Decodable {
  let box: NavBox
  let opacity: CGFloat
}

/// The blur behind the bar (#1358): the veil's box, full at the bar, fading out over `fade` points towards `edge`
private struct NavVeil: Decodable {
  let box: NavBox
  let fade: CGFloat
  let edge: String
  let opacity: CGFloat
  /// Web layers above the bar (a toast, the intro hint, a popover) that the blur leaves clear
  let holes: [NavHole]?
}

private struct NavHole: Decodable {
  let box: NavBox
  let r: CGFloat
}

private struct NavState: Decodable {
  let visible: Bool
  let opacity: CGFloat
  let icons: Bool
  let fontSize: CGFloat
  let tint: [CGFloat]?
  let pill: NavBox?
  let indicator: NavIndicator?
  let places: [NavPlace]
  let more: NavButton?
  let view: NavButton?
  let focused: String?
  let waiting: Bool
  /// Optional: a page from before #1358 posts none
  let veil: NavVeil?
}

private func color(_ rgb: [CGFloat]?) -> UIColor? {
  guard let rgb, rgb.count >= 3 else { return nil }
  return UIColor(red: rgb[0] / 255, green: rgb[1] / 255, blue: rgb[2] / 255, alpha: 1)
}

/// The SF Symbol for a place: the meaning of the web's Phosphor icon (AppNav `PLACE_ICONS`), filled when selected.
private func symbolName(_ icon: String, selected: Bool) -> String {
  let base: String
  switch icon {
  case "all": base = "checklist"
  case "board": base = "rectangle.split.3x1"
  case "statistics": base = "chart.bar"
  case "recap": base = "sun.horizon"
  case "settings": base = "gearshape"
  case "trash": base = "trash"
  default: base = "circle"
  }
  // `checklist` has no fill variant; every other base does
  return selected && base != "checklist" ? base + ".fill" : base
}

/// The glass's paper tint: the app is light only (DESIGN.md) and its primary label needs a light backdrop. Over a dark page
/// (the recap photo) untinted glass turns mid grey and the selected label falls to about 2:1; the paper tint keeps the
/// glass light, as the web's CSS glass does with its 72 % paper fill (#1326).
private let paperTint = UIColor(red: 0.98, green: 0.97, blue: 0.95, alpha: 0.72)

/// The selected place's chip and the "open" fill of ⋯ and view: a light step above the glass, like the web bar's
/// `--fill-on-canvas` chip, so the primary label keeps 4.5:1 also where a dark page darkens the glass.
private let softFill = UIColor(white: 1, alpha: 0.6)

// MARK: - Views

/// One place: an icon over a label (phone) or a label alone (iPad), as the web lays it out.
private final class PlaceView: UIView {
  let icon = UIImageView()
  let label = UILabel()

  override init(frame: CGRect) {
    super.init(frame: frame)
    isUserInteractionEnabled = false
    icon.contentMode = .center
    label.textAlignment = .center
    label.adjustsFontForContentSizeCategory = false
    addSubview(icon)
    addSubview(label)
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  func apply(_ place: NavPlace, icons: Bool, fontSize: CGFloat, tint: UIColor) {
    let size = max(fontSize, 10)
    label.text = place.label
    label.font = .systemFont(ofSize: size, weight: place.selected ? .semibold : .medium)
    label.textColor = place.selected ? tint : .label
    icon.isHidden = !icons
    if icons {
      // The stock tab bar's glyph: about 2.4 times its 10 pt label, medium weight
      let config = UIImage.SymbolConfiguration(pointSize: round(size * 1.7), weight: .medium, scale: .medium)
      icon.image = UIImage(systemName: symbolName(place.icon, selected: place.selected), withConfiguration: config)
      icon.tintColor = place.selected ? tint : .label
    }
    alpha = place.opacity
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    let labelHeight = ceil(label.font.lineHeight)
    if icon.isHidden {
      label.frame = bounds
      return
    }
    let iconHeight = ceil(label.font.pointSize * 2.4)
    let gap: CGFloat = 1
    let top = (bounds.height - iconHeight - gap - labelHeight) / 2
    icon.frame = CGRect(x: 0, y: top, width: bounds.width, height: iconHeight)
    label.frame = CGRect(x: 0, y: top + iconHeight + gap, width: bounds.width, height: labelHeight)
  }
}

/// ⋯ or the view trigger: a round interactive glass button with a round "open" fill and an optional status dot.
@available(iOS 26.0, *)
private final class RoundButton {
  let glass: UIVisualEffectView
  let openFill = UIView()
  let icon = UIImageView()
  let dot = UIView()
  let button = UIButton(type: .custom)

  init(symbol: String, onTap: @escaping () -> Void) {
    let effect = UIGlassEffect(style: .regular)
    effect.tintColor = paperTint
    effect.isInteractive = true
    glass = UIVisualEffectView(effect: effect)
    glass.cornerConfiguration = .capsule()
    openFill.backgroundColor = softFill
    openFill.isUserInteractionEnabled = false
    icon.image = UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 19, weight: .medium))
    icon.tintColor = .label
    icon.contentMode = .center
    icon.isUserInteractionEnabled = false
    dot.isUserInteractionEnabled = false
    dot.layer.borderWidth = 1.5
    dot.layer.borderColor = UIColor.white.cgColor
    button.addAction(UIAction { _ in onTap() }, for: .touchUpInside)
    for view in [openFill, icon, dot, button] as [UIView] { glass.contentView.addSubview(view) }
  }

  func apply(_ state: NavButton?) {
    guard let state, state.box.w > 0 else {
      glass.isHidden = true
      return
    }
    glass.isHidden = false
    glass.frame = state.box.rect
    let bounds = glass.bounds
    openFill.frame = bounds
    openFill.layer.cornerRadius = bounds.height / 2
    openFill.isHidden = !state.open
    icon.frame = bounds
    button.frame = bounds
    if let dotColor = color(state.dot) {
      dot.isHidden = false
      dot.backgroundColor = dotColor
      let size: CGFloat = 10
      dot.frame = CGRect(x: bounds.width * 0.62, y: bounds.height * 0.24, width: size, height: size)
      dot.layer.cornerRadius = size / 2
    } else {
      dot.isHidden = true
    }
  }
}

// MARK: - The blur behind the bar (#1358 D2)

/// The system's variable blur: the blur iOS draws under its own bars, strong at the bar and fading to none at the far
/// edge, with no tint (a material view laid a grey film over the paper, #1337 D3). It is a `UIVisualEffectView` whose
/// backdrop layer gets Core Animation's `variableBlur` filter with a gradient mask instead of the material's filters, and
/// whose tint views are hidden. The filter class is private and reached by name at runtime (a Personal-Team development
/// build, no App Store review); `make()` returns nil when the class or the backdrop layer is not there, and the web
/// keeps its CSS blur.
@available(iOS 26.0, *)
private final class VariableBlurView: UIView {
  /// Core Animation's backdrop layer itself: it blurs what lies under it with the filters it holds, with no material
  override class var layerClass: AnyClass { NSClassFromString("CABackdropLayer") ?? CALayer.self }

  /// About the CSS veil's `blur(0.75rem)`
  private static let radius: CGFloat = 12
  /// A new `variableBlur` filter: Core Animation copies a filter when the layer takes it, so a changed mask needs a new
  /// filter on the layer (changing the one it holds, or its key path, did not reach the screen on the simulator)
  private let makeFilter: () -> NSObject?
  private var filter: NSObject?
  private weak var backdrop: CALayer?
  private var maskKey = ""

  static func make() -> VariableBlurView? {
    guard let filterClass = NSClassFromString("CAFilter") as AnyObject as? NSObjectProtocol else {
      NSLog("kando-glass: no CAFilter, the web keeps its blur")
      return nil
    }
    let create = NSSelectorFromString("filterWithType:")
    let makeFilter: () -> NSObject? = {
      guard filterClass.responds(to: create) else { return nil }
      return filterClass.perform(create, with: "variableBlur")?.takeUnretainedValue() as? NSObject
    }
    guard makeFilter() != nil else {
      NSLog("kando-glass: no variableBlur filter, the web keeps its blur")
      return nil
    }
    let view = VariableBlurView(makeFilter: makeFilter)
    guard view.backdrop != nil else {
      NSLog("kando-glass: no backdrop layer in the effect view, the web keeps its blur")
      return nil
    }
    return view
  }

  private init(makeFilter: @escaping () -> NSObject?) {
    self.makeFilter = makeFilter
    super.init(frame: .zero)
    isUserInteractionEnabled = false
    backgroundColor = .clear
    backdrop = NSStringFromClass(type(of: layer)).contains("Backdrop") ? layer : nil
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  /// Keeps our filter on the backdrop layer (only once it has a mask: a mask-less variable blur draws black) and the
  /// tint views hidden. UIKit may put the material's filters back on a trait or effect change, so this runs on every
  /// layout.
  private func applyFilter() {
    guard let backdrop, let filter else { return }
    if (backdrop.filters?.first as AnyObject?) !== filter { backdrop.filters = [filter] }
  }

  func apply(_ veil: NavVeil) {
    frame = veil.box.rect
    // The holes in the veil's own coordinates
    let holes = (veil.holes ?? []).map { ($0.box.rect.offsetBy(dx: -veil.box.x, dy: -veil.box.y), $0.r) }
    let holeKey = holes.map { "\($0.0.debugDescription)/\($0.1)" }.joined(separator: ";")
    let key = "\(bounds.size.width)x\(bounds.size.height) \(veil.fade) \(veil.edge) \(holeKey)"
    if key != maskKey,
       let mask = Self.mask(size: bounds.size, fade: veil.fade, fadesAtTop: veil.edge == "top", holes: holes),
       let next = makeFilter() {
      maskKey = key
      next.setValue(Self.radius, forKey: "inputRadius")
      next.setValue(true, forKey: "inputNormalizeEdges")
      next.setValue(mask, forKey: "inputMaskImage")
      filter = next
    }
    applyFilter()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    applyFilter()
  }

  /// Opaque (full blur) over the bar, falling to clear (no blur) over `fade` points at the edge away from it: the CSS
  /// veil's mask, `linear-gradient(<dir>, opaque calc(100% - fade), transparent)`
  private static func mask(size: CGSize, fade: CGFloat, fadesAtTop: Bool, holes: [(CGRect, CGFloat)]) -> CGImage? {
    guard size.width >= 1, size.height >= 1 else { return nil }
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    // An 8-bit sRGB image: the filter reads no extended-range (half-float) mask
    format.preferredRange = .standard
    let image = UIGraphicsImageRenderer(size: CGSize(width: ceil(size.width), height: ceil(size.height)), format: format).image { ctx in
      let solid = 1 - min(max(fade, 0), size.height) / size.height
      let colors = [UIColor.black.cgColor, UIColor.black.cgColor, UIColor.clear.cgColor] as CFArray
      guard let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, solid, 1]) else { return }
      let h = ceil(size.height)
      // The filter reads its mask image bottom-up (Core Graphics' origin): draw in the view's top-down coordinates, flipped
      ctx.cgContext.translateBy(x: 0, y: h)
      ctx.cgContext.scaleBy(x: 1, y: -1)
      // From the bar side (opaque) to the fading edge (clear)
      let start = CGPoint(x: 0, y: fadesAtTop ? h : 0)
      let end = CGPoint(x: 0, y: fadesAtTop ? 0 : h)
      ctx.cgContext.drawLinearGradient(gradient, start: start, end: end, options: [])
      // Layers above the bar stay sharp: clear (no blur) at their boxes
      ctx.cgContext.setBlendMode(.clear)
      for (rect, radius) in holes { UIBezierPath(roundedRect: rect, cornerRadius: radius).fill() }
    }
    return image.cgImage
  }
}

// MARK: - The entry point

/// Found by Rust through the Objective-C runtime (src-tauri/src/ios_glass.rs, D3). Has no availability of its own, so
/// the lookup works on every iOS; the layer behind it exists only on iOS 26+ (D4).
@objc(KandoGlassBar)
final class KandoGlassBar: NSObject {
  private static var layer: AnyObject?

  /// Installs the layer over `webView` once; false below iOS 26 (no system glass, the web keeps its CSS bar).
  @objc(installOn:)
  static func install(on webView: WKWebView) -> Bool {
    guard #available(iOS 26.0, *) else {
      NSLog("kando-glass: iOS before 26, the web bar stays")
      return false
    }
    if layer == nil { layer = GlassBarLayer(webView: webView) }
    return true
  }
}

// MARK: - The layer

@available(iOS 26.0, *)
private final class GlassBarLayer: NSObject, WKScriptMessageHandler {
  private weak var webView: WKWebView?
  private let root = PassthroughView()
  private let pill: UIVisualEffectView
  private let indicator = UIView()
  private let lens: UIVisualEffectView
  private let focusRing = UIView()
  /// The blur behind the bar; nil when the system's variable blur cannot be built (the web keeps its CSS blur)
  private let blur: VariableBlurView? = VariableBlurView.make()
  private var placeViews: [String: PlaceView] = [:]
  private var more: RoundButton!
  private var view: RoundButton!
  private var state: NavState?
  private var tint = UIColor.systemGreen
  private var scrubbing: String?

  init(webView: WKWebView) {
    self.webView = webView
    let pillEffect = UIGlassEffect(style: .regular)
    pillEffect.tintColor = paperTint
    pill = UIVisualEffectView(effect: pillEffect)
    pill.cornerConfiguration = .capsule()
    let lensEffect = UIGlassEffect(style: .clear)
    lensEffect.isInteractive = true
    lens = UIVisualEffectView(effect: lensEffect)
    lens.cornerConfiguration = .capsule()
    super.init()

    root.frame = webView.bounds
    root.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    root.backgroundColor = .clear
    root.alpha = 0
    // The app is light only (DESIGN.md); the glass still adapts its content over dark pages
    root.overrideUserInterfaceStyle = .light
    // VoiceOver and the keyboard use the web elements at the same boxes (D2)
    root.accessibilityElementsHidden = true

    // Under the glass, over the web view: the page blurs away towards the bar (#1358)
    if let blur {
      blur.isHidden = true
      root.addSubview(blur)
    }

    indicator.isUserInteractionEnabled = false
    indicator.backgroundColor = softFill
    pill.contentView.addSubview(indicator)
    let press = UILongPressGestureRecognizer(target: self, action: #selector(scrub(_:)))
    press.minimumPressDuration = 0
    press.allowableMovement = .greatestFiniteMagnitude
    pill.addGestureRecognizer(press)
    root.addSubview(pill)

    more = RoundButton(symbol: "ellipsis") { [weak self] in self?.tap("app-nav-more") }
    view = RoundButton(symbol: "slider.horizontal.3") { [weak self] in self?.tap("view-trigger") }
    root.addSubview(more.glass)
    root.addSubview(view.glass)

    lens.isUserInteractionEnabled = false
    lens.alpha = 0
    root.addSubview(lens)

    focusRing.isUserInteractionEnabled = false
    focusRing.backgroundColor = .clear
    focusRing.layer.borderWidth = 2
    focusRing.isHidden = true
    root.addSubview(focusRing)

    webView.addSubview(root)
    webView.configuration.userContentController.add(self, name: "kandoNativeNav")
    NSLog("kando-glass: installed over the web view %@", NSCoder.string(for: webView.bounds))
    // The page may already run: tell it the handler is there
    webView.evaluateJavaScript("window.__kandoNativeNav && window.__kandoNativeNav.attach()")
  }

  // MARK: Web -> native

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    guard let text = message.body as? String, let data = text.data(using: .utf8) else { return }
    do {
      let next = try JSONDecoder().decode(NavState.self, from: data)
      apply(next)
      // The web stops painting its bar only once the glass is on screen: drawn at full opacity (no fade while the web
      // waits, see `apply`), and after this run loop's commit. A bar that is not visible yet (a modal at launch) keeps
      // the web bar until it is
      if next.waiting && root.alpha > 0.5 {
        // `true`: the blur behind the bar is drawn here too, so the web's CSS blur stops (#1358)
        let veil = blur != nil ? "true" : "false"
        DispatchQueue.main.async { [weak self] in self?.call("window.__kandoNativeNav && window.__kandoNativeNav.shown(\(veil))") }
      }
    } catch {
      NSLog("kando-glass: unreadable state: %@", String(describing: error))
    }
  }

  private func apply(_ s: NavState) {
    state = s
    if let t = color(s.tint) { tint = t }
    let target: CGFloat = s.visible ? s.opacity : 0
    if abs(root.alpha - target) > 0.001 {
      // A frame-by-frame web fade (the card drag) is followed as is; a modal opening or closing gets the stock fade.
      // While the web still paints its own bar (`waiting`), never fade: the glass takes over in one frame, no blink
      if abs(root.alpha - target) > 0.5 && !s.waiting {
        UIView.animate(withDuration: 0.2) { self.root.alpha = target }
      } else {
        root.alpha = target
      }
    }
    root.isUserInteractionEnabled = target > 0.5
    if target == 0 { endScrub(tapping: false) }

    UIView.performWithoutAnimation {
      layoutVeil(s, rootAlpha: target)
      layoutPill(s)
      more.apply(s.more)
      view.apply(s.view)
      layoutFocusRing(s)
    }
  }

  /// The blur sits in the root, which already carries the bar's fade (`rootAlpha`): its own alpha is the rest of the
  /// veil's posted opacity
  private func layoutVeil(_ s: NavState, rootAlpha: CGFloat) {
    guard let blur else { return }
    guard let veil = s.veil, veil.box.w > 0, veil.box.h > 0 else {
      blur.isHidden = true
      return
    }
    blur.isHidden = false
    blur.apply(veil)
    blur.alpha = rootAlpha > 0.001 ? min(1, veil.opacity / rootAlpha) : 0
  }

  private func layoutPill(_ s: NavState) {
    guard let p = s.pill, p.w > 0 else {
      pill.isHidden = true
      return
    }
    pill.isHidden = false
    pill.frame = p.rect
    var seen = Set<String>()
    for place in s.places {
      seen.insert(place.id)
      let placeView = placeViews[place.id] ?? makePlaceView(place.id)
      let frame = place.box.rect.offsetBy(dx: -p.x, dy: -p.y)
      placeView.frame = frame
      placeView.isHidden = frame.width < 1
      placeView.apply(place, icons: s.icons, fontSize: s.fontSize, tint: tint)
    }
    for (id, placeView) in placeViews where !seen.contains(id) {
      placeView.removeFromSuperview()
      placeViews[id] = nil
    }
    if let i = s.indicator, i.box.w > 0 {
      indicator.frame = i.box.rect.offsetBy(dx: -p.x, dy: -p.y)
      indicator.layer.cornerRadius = indicator.frame.height / 2
      indicator.alpha = i.opacity
    } else {
      indicator.alpha = 0
    }
  }

  private func makePlaceView(_ id: String) -> PlaceView {
    let placeView = PlaceView()
    pill.contentView.addSubview(placeView)
    placeViews[id] = placeView
    return placeView
  }

  private func layoutFocusRing(_ s: NavState) {
    let box = s.focused.flatMap { id in
      s.places.first { $0.id == id }?.box ?? [s.more, s.view].compactMap { $0 }.first { $0.id == id }?.box
    }
    guard let box, box.w > 0 else {
      focusRing.isHidden = true
      return
    }
    focusRing.isHidden = false
    focusRing.frame = box.rect.insetBy(dx: -3, dy: -3)
    focusRing.layer.cornerRadius = focusRing.frame.height / 2
    focusRing.layer.borderColor = tint.cgColor
  }

  // MARK: Native -> web

  private func call(_ script: String) {
    webView?.evaluateJavaScript(script)
  }

  private func tap(_ id: String) {
    // The id goes in as an argument, never spliced into the script
    webView?.callAsyncJavaScript(
      "window.__kandoNativeNav && window.__kandoNativeNav.tap(id)",
      arguments: ["id": id], in: nil, in: .page
    )
  }

  // MARK: Scrub lens (D5): press on the capsule, a glass lens follows the finger, release on a place taps it

  private func place(at point: CGPoint) -> NavPlace? {
    guard let s = state, let p = s.pill else { return nil }
    let x = point.x + p.x
    return s.places.first { $0.box.w > 1 && x >= $0.box.x && x < $0.box.x + $0.box.w }
  }

  @objc private func scrub(_ gesture: UILongPressGestureRecognizer) {
    let point = gesture.location(in: pill)
    switch gesture.state {
    case .began, .changed:
      moveLens(to: point, appearing: gesture.state == .began)
    case .ended:
      let inside = pill.bounds.insetBy(dx: -8, dy: -24).contains(point)
      endScrub(tapping: inside, at: point)
    default:
      endScrub(tapping: false)
    }
  }

  private func moveLens(to point: CGPoint, appearing: Bool) {
    guard let s = state, let p = s.pill, let hit = place(at: point) else { return }
    scrubbing = hit.id
    // The lens is a capsule a little larger than a place, standing out over the bar's edges like the stock one, and runs
    // with the finger, clamped to the capsule
    let height = p.h + 10
    let width = max(hit.box.w + 28, height * 1.4)
    let centerX = min(max(point.x + p.x, p.x + width / 2), p.x + p.w - width / 2)
    let frame = CGRect(x: centerX - width / 2, y: p.y + p.h / 2 - height / 2, width: width, height: height)
    if appearing {
      lens.frame = frame
      lens.transform = CGAffineTransform(scaleX: 0.8, y: 0.8)
      UIView.animate(withDuration: 0.25, delay: 0, usingSpringWithDamping: 0.7, initialSpringVelocity: 0) {
        self.lens.alpha = 1
        self.lens.transform = .identity
      }
    } else {
      UIView.animate(withDuration: 0.12, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
        self.lens.frame = frame
      }
    }
  }

  private func endScrub(tapping: Bool, at point: CGPoint? = nil) {
    let target = point.flatMap { place(at: $0) }?.id ?? scrubbing
    scrubbing = nil
    if lens.alpha > 0 {
      UIView.animate(withDuration: 0.2, delay: 0, options: .beginFromCurrentState) {
        self.lens.alpha = 0
        self.lens.transform = CGAffineTransform(scaleX: 0.9, y: 0.9)
      }
    }
    if tapping, let target { tap(target) }
  }
}
