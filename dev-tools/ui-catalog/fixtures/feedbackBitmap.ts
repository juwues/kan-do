import type { CatalogFixture } from '../useCatalog'
import { FIXTURE_MARKS, fixtureScreenshot } from '../feedbackFixture'

/**
 * A screenshot stand-in: a canvas drawn like a small board, which `drawImage` takes like an `ImageBitmap` (width,
 * height), with a rectangle and a redaction on top (the same screenshot the feedback samples show, `feedbackFixture.ts`).
 */
const fixture: CatalogFixture = () => ({
  bitmap: fixtureScreenshot(),
  annotations: FIXTURE_MARKS.map(mark => ({ ...mark })),
})
export default fixture
