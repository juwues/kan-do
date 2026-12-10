/**
 * @composable useNotionSetupApi
 * @description The Notion client the setup wizard reads databases and their schema with (#1163). The app gets
 * `new NotionClientAPI(token)`; a `/ui` catalog sample below a `NOTION_SETUP_API_OVERRIDE_KEY` provider gets a fixture
 * client instead, so the wizard's steps render on the web page without a request to Notion's proxy routes or the API.
 * @responsibility
 * - Reads the override in a component setup only (`useModuleStateOverride`), so the wizard resolves it once, at setup,
 *   and its later async calls reuse the factory it holds
 * - The app never provides the key: its path is `new NotionClientAPI(token)` alone
 * - A fixture client implements `NotionSetupApi` (the four reads of the wizard) and never writes
 */
import type { InjectionKey } from 'vue'
import { NotionClientAPI } from '~/integrations/NotionClientAPI'
import { useModuleStateOverride } from '~/composables/useModuleStateOverride'

/** The reads of the setup wizard: the databases and data sources a token can see, and one database's or data source's schema. */
export type NotionSetupApi = Pick<NotionClientAPI, 'searchDatabases' | 'searchDataSources' | 'getDatabase' | 'getDataSource'>
export type NotionSetupApiFactory = (token: string) => NotionSetupApi

/** Provided only by a `/ui` catalog fixture (dev tool, #1163). The app never provides it. */
export const NOTION_SETUP_API_OVERRIDE_KEY: InjectionKey<NotionSetupApiFactory> = Symbol('notion-setup-api-override')

/** The client factory of the wizard: a `/ui` fixture's below a provider (component setup only), else the real client. */
export function useNotionSetupApi(): NotionSetupApiFactory {
  return useModuleStateOverride(NOTION_SETUP_API_OVERRIDE_KEY) ?? ((token: string) => new NotionClientAPI(token))
}
