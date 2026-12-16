# Formats the lines `ios-scrollviews.sh` reads out of the app with lldb into one table:
#   WKScrollView bounces=0 alwaysBounceVertical=0 content=NSSize: {393, 852} bounds=NSRect: {{0, 0}, {393, 852}}
# Columns: the view class, content and bounds size, whether the content overflows the bounds vertically (a view that
# does not overflow bounces only with alwaysBounceVertical), `bounces`, `alwaysBounceVertical`. The root `WKScrollView`
# is printed first, the `WKChildScrollView`s after it in the order WebKit built them. Prints nothing for no view.
function size(text, which,    nums, n, t) {
  t = text
  n = 0
  while (match(t, /-?[0-9]+(\.[0-9]+)?/)) {
    nums[++n] = substr(t, RSTART, RLENGTH) + 0
    t = substr(t, RSTART + RLENGTH)
  }
  if (n < 2) return ""
  return (which == "last" ? nums[n - 1] "x" nums[n] : nums[1] "x" nums[2])
}
function field(line, key,    t) {
  t = line
  if (!match(t, key "=")) return ""
  t = substr(t, RSTART + RLENGTH)
  if (match(t, / [A-Za-z]+=/)) t = substr(t, 1, RSTART - 1)
  return t
}
/^WK[A-Za-z]*ScrollView / {
  view = $1
  content = size(field($0, "content"), "first")
  bounds = size(field($0, "bounds"), "last")
  split(content, c, "x"); split(bounds, b, "x")
  overflow = (content == "" || bounds == "") ? "?" : (c[2] > b[2] ? "yes" : "no")
  row = sprintf("%-20s %-12s %-12s %-9s %-8s %s", view, content == "" ? "?" : content, bounds == "" ? "?" : bounds, overflow, field($0, "bounces"), field($0, "alwaysBounceVertical"))
  if (view == "WKScrollView") root[++nroot] = row; else child[++nchild] = row
}
END {
  if (nroot + nchild == 0) exit
  printf "%-20s %-12s %-12s %-9s %-8s %s\n", "view", "content", "bounds", "overflow", "bounces", "alwaysBounceV"
  for (i = 1; i <= nroot; i++) print root[i]
  for (i = 1; i <= nchild; i++) print child[i]
}
