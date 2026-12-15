# Picks the device `ios-build.sh --device` installs on, from the table `xcrun devicectl list devices` prints:
#   Name   Hostname   Identifier                       State                Model              Reality
#   iPhone von X      00008110-... (UDID)              connected            iPhone 13 mini ... physical
# A device qualifies when its Reality column is `physical`, its State (the word after "(UDID)") is `connected` or
# `available` (a paired phone without a tunnel up reads `available (paired)`, a locked one `connected (no DDI)`; `devicectl device install app` brings the
# tunnel up itself) and its Model starts with `iPhone` or `iPad` (a paired Apple Watch or Apple TV also reads
# `available (paired)` and cannot take this app). A `connected` one wins over an `available` one. Prints the UDID;
# nothing when no device qualifies.
$NF == "physical" {
  at = index($0, "(UDID)")
  if (at == 0) next
  rest = substr($0, at + 6)
  if (!match(rest, /^[ \t]+(connected|available)( \([^)]*\))?[ \t]+(iPhone|iPad)/)) next
  state = rest
  sub(/^[ \t]+/, "", state)
  sub(/[ \t].*$/, "", state)
  n = split(substr($0, 1, at - 1), parts, /[ \t]+/)
  while (n > 0 && parts[n] == "") n--
  udid = parts[n]
  if (state == "connected" && connected == "") connected = udid
  else if (state == "available" && available == "") available = udid
}
END {
  if (connected != "") print connected
  else if (available != "") print available
}
