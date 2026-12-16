# Picks the simulator `ios-scrollviews.sh` runs on, from the text `xcrun simctl list devices available` prints:
#   -- iOS 27.0 --
#       iPhone 17 (8CED147F-4A03-44CF-9A69-F3BAA15B675F) (Shutdown)
# Variables: `class` = iPhone or iPad (the device name starts with it), `prefer` = the preferred device name (optional),
# `want` = a UDID or exact name the caller asked for (optional: only that device qualifies, in any state).
# Only `-- iOS x.y --` sections count (a watchOS or tvOS runtime never holds an iPhone or iPad). Rank: a Booted device
# first (it costs no boot and is the one the user already looks at), then the preferred name, then the newest iOS
# runtime, then the listing order. Prints `<udid><TAB><name><TAB>iOS <version><TAB><state>`; nothing without a match.
BEGIN { FS = "\n" }
/^-- / {
  ios = 0
  if (match($0, /^-- iOS [0-9]+(\.[0-9]+)* --/)) {
    ios = 1
    version = $0
    sub(/^-- iOS /, "", version)
    sub(/ --.*$/, "", version)
    n = split(version, v, ".")
    rank = v[1] * 1000 + (n > 1 ? v[2] : 0)
  }
  next
}
ios && match($0, /^[ \t]+.+ \([0-9A-Fa-f]+(-[0-9A-Fa-f]+)+\) \([^)]+\)[ \t]*$/) {
  line = $0
  sub(/^[ \t]+/, "", line)
  sub(/[ \t]+$/, "", line)
  state = line; sub(/^.* \(/, "", state); sub(/\)$/, "", state)
  rest = line; sub(/ \([^)]*\)$/, "", rest)
  udid = rest; sub(/^.* \(/, "", udid); sub(/\)$/, "", udid)
  name = rest; sub(/ \([^)]*\)$/, "", name)
  if (index(name, class) != 1) next
  if (state ~ /navailable/) next
  if (want != "" && udid != want && name != want) next
  score = (state == "Booted" ? 1000000 : 0) + (prefer != "" && name == prefer ? 100000 : 0) + rank
  if (best == "" || score > bestScore) {
    best = udid "\t" name "\tiOS " version "\t" state
    bestScore = score
  }
}
END { if (best != "") print best }
