/**
 * @module notionSetupFixture
 * @description The Notion setup fixture of the `/ui` catalog (#1163): the client the setup wizard reads with
 * (`useNotionSetupApi`), provided under `NOTION_SETUP_API_OVERRIDE_KEY`, plus the two stores a step is chosen from (the
 * Notion config and the integration health) seeded in the sample's own Pinia. `WizardController` and `NotionSetupFlow`
 * render their steps from it on the web: a step that lists databases or reads a schema gets the fixture's, so no
 * request reaches Notion's proxy routes or the API, and nothing touches the Keychain.
 * @responsibility
 * - Answer the wizard's four reads from fixed data (`demoNotionSchema`, one database with one data source); never write
 * - Seed `useNotionConfigStore` / `useIntegrationHealthStore` only below the board sample host (`host: 'board'`): they resolve to
 *   the sample's own Pinia (no persistence plugin), never the app's; a stored config carries no archive status, so no backfill starts
 * - Call inside a component setup only (a fixture runs in the sample's setup): `provide` needs one
 *
 * Dev only, like everything under `dev-tools/ui-catalog/`.
 */
import { provide } from 'vue'
import { NOTION_SETUP_API_OVERRIDE_KEY, type NotionSetupApi, type NotionSetupApiFactory } from '~/composables/useNotionSetupApi'
import { useNotionConfigStore } from '~/store/notionConfig'
import { useIntegrationHealthStore } from '~/store/integrationHealth'
import type { NotionConfig, NotionDatabaseSummary } from '~/types/notion'
import { demoNotionSchema } from './fixtureData'

/** A made-up token (never a real one): the wizard accepts the `ntn_` prefix and checks nothing else in a sample. */
export const FIXTURE_NOTION_TOKEN = 'ntn_fixture_token_0000'
const DATABASE_ID = 'fixture-database'
const DATA_SOURCE_ID = 'fixture-data-source'

/** The one database the fixture client lists. */
export const FIXTURE_DATABASES: NotionDatabaseSummary[] = [
  { id: DATABASE_ID, title: 'Aufgaben', dataSources: [{ id: DATA_SOURCE_ID, name: 'Alle Aufgaben', databaseId: DATABASE_ID, databaseTitle: 'Aufgaben' }] },
]

/** The fixture's client: lists the fixture database and answers every schema read with the demo schema. Exported for its test. */
export function createNotionSetupApi(): NotionSetupApi {
  return {
    searchDatabases: async () => ({ results: FIXTURE_DATABASES }),
    searchDataSources: async () => ({ results: [] }),
    getDatabase: async (id: string) => ({ id, properties: demoNotionSchema(), title: [] }),
    getDataSource: async (id: string) => ({ id, name: 'Alle Aufgaben', properties: demoNotionSchema() }),
  }
}

/** A configured connection, as the settings read it: no archive status and no data source, so saving it starts no backfill. */
export function fixtureNotionConfig(): NotionConfig {
  return {
    token: FIXTURE_NOTION_TOKEN,
    databaseId: DATABASE_ID,
    databaseName: 'Aufgaben',
    dataSourceId: null,
    propertyMapping: { title: 'Name', status: 'Status', priority: 'Priority', dueDate: 'Due', topic: 'Topic', customProperties: [] },
    statusMapping: { today: 'Today', doing: 'Doing', done: 'Done', waiting: 'Waiting' },
  }
}

export interface NotionSetupFixture {
  /** Seed a stored connection (a settings run, or a setup that already has its token). */
  configured?: boolean
  /** Mark the Notion connection broken: the repair notice of the token step. */
  broken?: boolean
}

/** Provides the fixture client to the sample below the calling setup and seeds the sample's stores (a catalog fixture's body). */
export function provideNotionSetupFixture(fixture: NotionSetupFixture = {}): void {
  const factory: NotionSetupApiFactory = () => createNotionSetupApi()
  provide(NOTION_SETUP_API_OVERRIDE_KEY, factory)
  if (fixture.configured) useNotionConfigStore().setConfig(fixtureNotionConfig())
  if (fixture.broken) useIntegrationHealthStore().markBroken('notion', 'fixture')
}
