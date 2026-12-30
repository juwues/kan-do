import { isAppStoreApp } from '~/utils/appStore';
import { isTauri } from '~/utils/isTauri';

/**
 * Desktop-only routes (e.g. /settings/github): the web build has no Keychain, so the route does not
 * exist there and redirects to the board. The Mac App Store build has no use for GitHub tokens (ADR 025).
 */
export default defineNuxtRouteMiddleware((to) => {
  if (import.meta.server) return;
  if (!isTauri()) return navigateTo('/tasks', { replace: true });
  if (isAppStoreApp() && to.path.startsWith('/settings/github')) return navigateTo('/settings', { replace: true });
});
