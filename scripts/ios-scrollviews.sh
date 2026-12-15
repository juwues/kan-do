#!/usr/bin/env bash
# Lists the native scroll views of the Kan-do iOS app running in a simulator (docs/features/ios-spike.md, Build and run):
# the root `WKScrollView` and every `WKChildScrollView` (WebKit builds one per overflowing scroller) with `bounces`,
# `alwaysBounceVertical`, the content size and the bounds. Reads them with `lldb` (the attach pauses the app for a
# moment, then detaches); changes nothing in the app.
#   bash scripts/ios-scrollviews.sh [<simulator udid>|booted]
set -euo pipefail
DEVICE="${1:-booted}"
BUNDLE_ID=io.github.jaylouiz.kando
PID=$(xcrun simctl spawn "$DEVICE" launchctl list | awk -v id="UIKitApplication:$BUNDLE_ID" 'index($3, id) { print $1; exit }')
if [ -z "${PID:-}" ] || [ "$PID" = "-" ]; then
  echo "kan-do is not running on '$DEVICE' (npm run ios:build installs and starts it)" >&2
  exit 1
fi
lldb -p "$PID" --batch \
  -o 'expr -l objc -O -- @import UIKit; @import CoreGraphics; NSMutableString *out = [NSMutableString string]; NSMutableArray *kdq = [NSMutableArray array]; for (id window in [(UIApplication *)[UIApplication sharedApplication] windows]) { [kdq addObject:window]; } while ([kdq count]) { NSObject *view = (NSObject *)[kdq objectAtIndex:0]; [kdq removeObjectAtIndex:0]; for (id sub in (NSArray *)[view subviews]) { [kdq addObject:sub]; } NSString *name = NSStringFromClass((Class)[view class]); if ([name hasPrefix:@"WK"] && [name hasSuffix:@"ScrollView"]) { [out appendFormat:@"%@ bounces=%d alwaysBounceVertical=%d content=%@ bounds=%@\n", name, (int)[[view valueForKey:@"bounces"] boolValue], (int)[[view valueForKey:@"alwaysBounceVertical"] boolValue], [view valueForKey:@"contentSize"], [view valueForKey:@"bounds"]]; } } out' \
  -o 'detach' 2>&1 | grep -E '^WK[A-Za-z]*ScrollView ' || echo "no WK scroll view found" >&2
