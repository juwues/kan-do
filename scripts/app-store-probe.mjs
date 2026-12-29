// TEMPORARY, reverted right after the run: proves the Mac App Store variant on the GitHub Mac (PR 1381).
import { execSync, spawn, spawnSync } from 'node:child_process'
import { homedir } from 'node:os'
const sh = (c) => { console.log(`$ ${c}`); console.log(spawnSync('bash', ['-c', c], { encoding: 'utf8', maxBuffer: 1 << 28 }).stdout) }
execSync('cd src-tauri && ~/.cargo/bin/cargo test --lib --locked --no-default-features', { stdio: 'inherit', shell: '/bin/bash' })
execSync('node scripts/app-store.mjs --local --debug', { stdio: 'inherit' })
const app = 'src-tauri/target/debug/bundle/macos/Kan-do.app'
sh(`codesign -d --entitlements - --xml ${app} 2>/dev/null; plutil -p ${app}/Contents/Info.plist`)
const bin = execSync(`ls ${app}/Contents/MacOS/* | head -1`, { encoding: 'utf8', shell: '/bin/bash' }).trim()
const child = spawn(bin, [], { stdio: 'inherit' })
await new Promise(r => setTimeout(r, 25000))
const alive = child.exitCode === null && child.signalCode === null
console.log(`PROBE alive after 25 s: ${alive}`)
sh(`find "${homedir()}/Library/Containers/io.github.jaylouiz.kando/Data" -type f -not -path '*/WebKit/*' 2>/dev/null | head -40`)
sh(`cat "${homedir()}/Library/Containers/io.github.jaylouiz.kando/Data/Library/Logs/io.github.jaylouiz.kando/"*.log | tail -40`)
sh(`log show --last 2m --style compact --predicate 'eventMessage CONTAINS "deny" AND eventMessage CONTAINS "${bin.split('/').pop()}"' | sort -k6 | uniq | head -40`)
sh(`screencapture -x "$RUNNER_TEMP/out/store-app.png"; echo shot`)
child.kill()
if (!alive) process.exit(1)
