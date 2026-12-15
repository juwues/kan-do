# Picks the device `ios-build.sh --device` installs on, from the table `xcrun devicectl list devices` prints:
#   Name   Hostname   Identifier                       State                Model              Reality
#   iPhone von X      00008110-... (UDID)              connected            iPhone 13 mini ... physical
# A physical device qualifies when its State (the word after "(UDID)") is `connected` or `available` (a paired phone
# without a tunnel up reads `available (paired)`; `devicectl device install app` brings the tunnel up itself). A
# `connected` one wins over an `available` one. Prints the UDID; nothing when no device qualifies.
/physical/ {
  for (i = 2; i <= NF; i++) {
    if ($i != "(UDID)") continue
    state = $(i + 1)
    if (state == "connected" && connected == "") connected = $(i - 1)
    else if (state == "available" && available == "") available = $(i - 1)
    break
  }
}
END {
  if (connected != "") print connected
  else if (available != "") print available
}
