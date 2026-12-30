/**
 * @composable useICloudStart
 * @description First run of the Mac App Store build (ADR 025): starts the board in the app's own iCloud folder, so a second
 * Mac finds the board of the first one without a folder picker.
 * @responsibility
 * - `findBoard` says whether another device already keeps a board there (the welcome page offers it then)
 * - `startInICloud` moves the still empty data file there, or takes the board that is there and reloads the app
 * - Never replaces data in iCloud: a file that is there always wins over a first run
 */
import { useDataFolder } from '~/composables/useDataFolder'
import { getDataBackend } from '~/lib/dataStorage'
import { isAppStoreApp } from '~/utils/appStore'

/** `ready`: the data file lives in iCloud now; `reloading`: the board from iCloud takes over; else the reason (`settings.data.icloud.*`). */
export type ICloudStart = 'ready' | 'reloading' | 'off' | 'downloading' | 'failed'

export function useICloudStart() {
  const dataFolder = useDataFolder()

  async function findBoard(): Promise<boolean> {
    const backend = getDataBackend()
    if (!isAppStoreApp() || !backend) return false
    return backend.icloudFolder().then(found => found.hasData, () => false)
  }

  async function startInICloud(): Promise<ICloudStart> {
    try {
      const found = await dataFolder.lookUpICloud()
      if (found.kind !== 'found') return found.kind
      const { folder, info } = found.choice
      // Back and confirmed again: the file is there already
      if (info.isCurrent) return 'ready'
      if (info.existing === 'none') {
        await dataFolder.applyFolder(folder, 'move')
        return 'ready'
      }
      await dataFolder.applyFolder(folder, 'use')
      return 'reloading'
    } catch {
      return 'failed'
    }
  }

  return { findBoard, startInICloud }
}
