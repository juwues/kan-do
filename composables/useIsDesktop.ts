/**
 * @composable useIsDesktop
 * @description The one desktop breakpoint (`lib/breakpoints.ts`, 768px) ("desktop" = the viewport is at least 768px wide) as a live ref.
 * @responsibility
 * - Single source for the modal-or-drawer choice: `ResponsiveOverlay`, the task detail layout and the topic editor
 * - `useOverlayIsDesktop()` follows the enclosing overlay's variant when there is one, the live query otherwise
 * - `useIsDesktop()` follows an ancestor's `DESKTOP_OVERRIDE_KEY` when one provides it (the `/ui` overlay stage, #1154), the
 *   live query otherwise; the app provides none, so its path is the query alone
 * - Read synchronously on the client (SPA, SSR is off), so the first render already has the right variant
 */

import { getCurrentInstance, inject, type InjectionKey, type Ref } from 'vue';
import { useMediaQuery } from '@vueuse/core';
import { BREAKPOINT_QUERIES } from '~/lib/breakpoints';

export const DESKTOP_QUERY = BREAKPOINT_QUERIES.desktop;

/**
 * Provided by `ResponsiveOverlay`: the variant it actually renders (modal/slideover vs drawer).
 * It is fixed while the overlay is open, so the content never disagrees with its shell after a resize (#199).
 */
export const OVERLAY_DESKTOP_KEY: InjectionKey<Readonly<Ref<boolean>>> = Symbol('overlay-desktop');

/**
 * Provided only by the `/ui` overlay stage (dev tool, #1154): the breakpoint its overlays render at, so the catalog's
 * 390 px choice shows a sheet's phone form on a desktop window. The app never provides it.
 */
export const DESKTOP_OVERRIDE_KEY: InjectionKey<Readonly<Ref<boolean>>> = Symbol('desktop-override');

/** Live: follows the viewport, or an ancestor's `DESKTOP_OVERRIDE_KEY`. Call in setup (outside one it reads the query). */
export const useIsDesktop = (): Readonly<Ref<boolean>> =>
  (getCurrentInstance() ? inject(DESKTOP_OVERRIDE_KEY, null) : null) ?? useMediaQuery(DESKTOP_QUERY);

/** Live phone query (`< 768px`), for board code that reacts to the phone layout (swipe pages, edge-scroll). Call in setup. */
export const useIsPhone = (): Readonly<Ref<boolean>> => useMediaQuery(BREAKPOINT_QUERIES.phone);

/** One-off read of the phone query for an imperative handler (a scroll on mount); client only. Never a reactive source. */
export const isPhoneNow = (): boolean => window.matchMedia(BREAKPOINT_QUERIES.phone).matches;

/**
 * For content hosted by a `ResponsiveOverlay`: the overlay's frozen variant, or the live query when the content
 * is rendered outside one (a preview, a settings page). Call in setup.
 */
export const useOverlayIsDesktop = (): Readonly<Ref<boolean>> => inject(OVERLAY_DESKTOP_KEY, null) ?? useIsDesktop();
