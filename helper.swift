// skydive-mcp helper: the only part that touches the Skydive window. JSON on stdin, JSON on stdout.
// Commands: status | send {"request": text} | stop
import AppKit
import ApplicationServices

func finish(_ object: [String: Any]) -> Never {
  FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: object, options: .sortedKeys))
  exit(0)
}
func fail(_ code: String) -> Never { finish(["error": code]) }

func get(_ e: AXUIElement, _ key: String) -> AnyObject? {
  var value: CFTypeRef?
  return AXUIElementCopyAttributeValue(e, key as CFString, &value) == .success ? value : nil
}
func text(_ e: AXUIElement, _ key: String) -> String { get(e, key) as? String ?? "" }
func children(_ e: AXUIElement, _ key: String = "AXChildren") -> [AXUIElement] { get(e, key) as? [AXUIElement] ?? [] }
func find(_ e: AXUIElement, depth: Int = 0, _ match: (AXUIElement) -> Bool) -> AXUIElement? {
  if match(e) { return e }
  if depth >= 9 { return nil }
  for child in children(e) { if let hit = find(child, depth: depth + 1, match) { return hit } }
  return nil
}
func until(_ seconds: Double, _ check: () -> Bool) -> Bool {
  let end = ProcessInfo.processInfo.systemUptime + seconds
  while !check() {
    if ProcessInfo.processInfo.systemUptime > end { return false }
    usleep(20_000)
  }
  return true
}

let apps = NSRunningApplication.runningApplications(withBundleIdentifier: "com.openai.sky.dive")
guard AXIsProcessTrusted() else { fail("accessibility_required") }
guard !apps.isEmpty else { fail("skydive_not_running") }
guard apps.count == 1 else { fail("several_skydives_running") }
let pid = apps[0].processIdentifier
let app = AXUIElementCreateApplication(pid)
AXUIElementSetMessagingTimeout(app, 2)

func menuItem(_ title: String) -> AXUIElement? {
  guard let bar = get(app, "AXMenuBar") else { return nil }
  let session = children(bar as! AXUIElement).first { text($0, "AXTitle") == "Session" }
  return session.flatMap { find($0) { text($0, "AXRole") == "AXMenuItem" && text($0, "AXTitle") == title } }
}
/// nil when the menu cannot be read. An unreadable Skydive is never called idle.
func working() -> Bool? { menuItem("Stop Skydive").flatMap { get($0, "AXEnabled") as? Bool } }
func box() -> AXUIElement? {
  for window in children(app, "AXWindows") {
    if let hit = find(window, { text($0, "AXRole") == "AXTextArea" && text($0, "AXDescription") == "Instructions" }) {
      return hit
    }
  }
  return nil
}
func key(_ code: CGKeyCode, _ string: String = "") {
  let units = Array(string.utf16)
  for down in [true, false] {
    guard let event = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: down) else { return }
    event.flags = []
    if down && !units.isEmpty { event.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units) }
    event.postToPid(pid)
  }
  usleep(8_000)
}
func type(_ string: String) {
  var part = ""
  for character in string {
    if part.utf16.count + String(character).utf16.count > 20 { key(0, part); part = "" }
    part.append(character)
  }
  if !part.isEmpty { key(0, part) }
}
/// Only what this helper put there: cut short, or mixed with a few keys the user was typing elsewhere.
func ours(_ value: String, _ request: String) -> Bool {
  if value.isEmpty || (value.count >= 10 && request.hasPrefix(value)) { return true }
  guard value.count <= request.count + 40 else { return false }
  var rest = Substring(value)
  for character in request {
    guard let at = rest.firstIndex(of: character) else { return false }
    rest = rest[rest.index(after: at)...]
  }
  return true
}
func set(_ e: AXUIElement, _ value: String) { AXUIElementSetAttributeValue(e, "AXValue" as CFString, value as CFString) }
/// Skydive's box takes the focus only while its window is active, so try the gentle way first, then bring it forward.
func focused(_ e: AXUIElement) -> Bool {
  func has() -> Bool { get(e, "AXFocused") as? Bool == true }
  func ask() { AXUIElementSetAttributeValue(e, "AXFocused" as CFString, kCFBooleanTrue) }
  if has() { return true }
  ask()
  if until(0.3, has) { return true }
  for _ in 0..<2 {
    AXUIElementSetAttributeValue(app, "AXFrontmost" as CFString, kCFBooleanTrue)
    if let window = get(e, "AXWindow") { AXUIElementPerformAction(window as! AXUIElement, "AXRaise" as CFString) }
    ask()
    if until(0.5, has) { return true }
  }
  return false
}

func voiceOn() -> Bool { menuItem("Stop Voice") != nil }
var micFrom: TimeInterval?, micMs = 0
/// Turns the microphone off and confirms it from Skydive's menu. While voice connects the menu still says
/// "Start Voice", so it has to stay off for a moment before it counts.
func silence() -> Bool {
  var quietSince: TimeInterval?
  return until(12) {
    let now = ProcessInfo.processInfo.systemUptime
    if let stop = menuItem("Stop Voice") {
      micFrom = micFrom ?? now
      quietSince = nil
      AXUIElementPerformAction(stop, "AXPress" as CFString)
      usleep(200_000)
      return false
    }
    guard menuItem("Start Voice") != nil else { quietSince = nil; return false }
    if let from = micFrom { micMs += Int((now - from) * 1000); micFrom = nil }
    quietSince = quietSince ?? now
    return now - quietSince! > (micMs > 0 ? 1 : 2)
  }
}
/// Skydive looks busy for a few seconds after it opens. Wait, so that is not mistaken for our task.
func settle() { _ = until(8) { box() != nil && working() == false } }

/// Opens the box from the menu. Skydive reopens in the mode the user had last, which can be voice.
func show() {
  guard until(3, { menuItem("Show Composer") != nil || box() != nil }), box() == nil,
    let item = menuItem("Show Composer") else { return }
  AXUIElementPerformAction(item, "AXPress" as CFString)
  guard silence() else { fail("voice_stuck") }
  settle()
}
/// A box opened by hand ignores programs. One opened through voice mode accepts them, so voice is started and turned
/// off again at once. Only ever done with an empty box and no task running, so nothing can be lost.
func openThroughVoice() {
  for _ in 0..<3 where box() != nil {
    guard let now = box(), text(now, "AXValue").isEmpty else { fail("box_has_text") }
    if let hide = menuItem("Hide Composer") { AXUIElementPerformAction(hide, "AXPress" as CFString) }
    _ = until(1.5) { box() == nil }
  }
  guard box() == nil else { fail("no_focus") }
  guard until(3, { menuItem("Start Voice") != nil }), let start = menuItem("Start Voice") else { return }
  AXUIElementPerformAction(start, "AXPress" as CFString)
  let connected = until(15) { voiceOn() }
  guard silence() else { fail("voice_stuck") }
  guard connected else { fail("voice_unavailable") }
  settle()
}

switch CommandLine.arguments.dropFirst().first ?? "" {
case "status":
  let draft = box().map { !text($0, "AXValue").isEmpty } ?? false
  let busy = working(), voice = voiceOn()
  finish(["working": busy ?? false, "voice": voice, "readable": busy != nil, "draft": draft, "ready": busy == false && !voice && !draft])

case "stop":
  guard working() == true, let item = menuItem("Stop Skydive") else { fail("nothing_to_stop") }
  finish(["stopped": AXUIElementPerformAction(item, "AXPress" as CFString) == .success])

case "send":
  let input = try? JSONSerialization.jsonObject(with: FileHandle.standardInput.readDataToEndOfFile()) as? [String: Any]
  guard let request = input?["request"] as? String, !request.isEmpty,
    request.rangeOfCharacter(from: .newlines.union(.controlCharacters)) == nil else { fail("invalid_request") }
  guard working() == false, !voiceOn() else { fail("busy") }
  let mic = input?["mic"] as? Bool != false
  func takesFocus() -> Bool {
    guard let now = box() else { return false }
    if get(now, "AXFocused") as? Bool == true { return true }
    AXUIElementSetAttributeValue(now, "AXFocused" as CFString, kCFBooleanTrue)
    return until(0.4) { get(now, "AXFocused") as? Bool == true }
  }
  if let now = box(), !text(now, "AXValue").isEmpty { fail("box_has_text") }
  if !takesFocus() {
    if mic { openThroughVoice() } else if box() == nil { show() }
  }
  guard let first = box() else { fail("box_not_found") }
  guard text(first, "AXValue").isEmpty else { fail("box_has_text") }
  // Fill in one step, so keys the user is typing cannot land inside the task. Skydive sometimes ignores Return
  // after that; then the text is still there and it is typed instead. At most one attempt per call can have been
  // taken by Skydive, because the box must still hold the exact request before the next one.
  guard !voiceOn() else { fail("voice_stuck") }
  guard working() == false else { fail("busy") }
  for attempt in 0..<3 {
    guard let field = box(), text(field, "AXValue").isEmpty else { fail("box_changed") }
    // The focus flag is not reliable after voice mode, so it only picks the method. What counts is the text that arrives.
    let hasFocus = focused(field)
    let fill = attempt == 0 && hasFocus
    if fill { set(field, request) } else { type(request) }
    _ = until(fill ? 0.3 : 3) { text(field, "AXValue").count >= request.count }
    if text(field, "AXValue") == request {
      key(36)
      if until(2, { box().map { text($0, "AXValue") } != request }) { finish(["sent": true, "mic_ms": micMs]) }
      if working() != false { finish(["sent": true, "mic_ms": micMs]) }
    }
    if !fill && box().map({ text($0, "AXValue").isEmpty }) == true { fail(mic ? "no_focus" : "needs_voice") }
    guard let now = box(), ours(text(now, "AXValue"), request) else { fail("box_changed") }
    set(now, "")
    guard until(1, { text(now, "AXValue").isEmpty }) else { fail("box_changed") }
  }
  fail("not_accepted")

default: fail("unknown_command")
}
