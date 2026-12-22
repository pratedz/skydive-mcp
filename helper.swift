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
func focused(_ e: AXUIElement) -> Bool {
  if get(e, "AXFocused") as? Bool == true { return true }
  AXUIElementSetAttributeValue(e, "AXFocused" as CFString, kCFBooleanTrue)
  return until(0.5) { get(e, "AXFocused") as? Bool == true }
}

switch CommandLine.arguments.dropFirst().first ?? "" {
case "status":
  let draft = box().map { !text($0, "AXValue").isEmpty } ?? false
  let busy = working()
  finish(["working": busy ?? false, "readable": busy != nil, "draft": draft, "ready": busy == false && !draft])

case "stop":
  guard working() == true, let item = menuItem("Stop Skydive") else { fail("nothing_to_stop") }
  finish(["stopped": AXUIElementPerformAction(item, "AXPress" as CFString) == .success])

case "send":
  let input = try? JSONSerialization.jsonObject(with: FileHandle.standardInput.readDataToEndOfFile()) as? [String: Any]
  guard let request = input?["request"] as? String, !request.isEmpty,
    request.rangeOfCharacter(from: .newlines.union(.controlCharacters)) == nil else { fail("invalid_request") }
  guard working() == false else { fail("busy") }
  if box() == nil, let show = menuItem("Show Composer") {
    AXUIElementPerformAction(show, "AXPress" as CFString)
    _ = until(4) { box() != nil }
  }
  guard let first = box() else { fail("box_not_found") }
  guard text(first, "AXValue").isEmpty else { fail("box_has_text") }
  // Fill in one step, so keys the user is typing cannot land inside the task. Skydive sometimes ignores Return
  // after that; then the text is still there and it is typed instead. At most one attempt per call can have been
  // taken by Skydive, because the box must still hold the exact request before the next one.
  for attempt in 0..<3 {
    guard let field = box(), text(field, "AXValue").isEmpty, focused(field) else { fail("box_changed") }
    if attempt == 0 { set(field, request) } else { type(request) }
    _ = until(attempt == 0 ? 0.3 : 3) { text(field, "AXValue").count >= request.count }
    if focused(field) && text(field, "AXValue") == request {
      key(36)
      if until(2, { box().map { text($0, "AXValue") } != request }) { finish(["sent": true]) }
      if working() != false { finish(["sent": true]) }
    }
    guard let now = box(), ours(text(now, "AXValue"), request) else { fail("box_changed") }
    set(now, "")
    guard until(1, { text(now, "AXValue").isEmpty }) else { fail("box_changed") }
  }
  fail("not_accepted")

default: fail("unknown_command")
}
