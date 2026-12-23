/**
 * The one door. The plugin reaches the desktop app's engine and renderer
 * (vendored at a pin by scripts/sync-app-engine.sh) only through this file,
 * so a pin bump touches vendor/ and here, nowhere else. Never edit vendor/ by
 * hand: fix the code in liefwork-desktop and bump the pin.
 */
export { build, defaultEngineConfig, defaultWoodConfig } from "../../vendor/liefwork-desktop/src/library/index.ts";
export { defaultFrondConfig } from "../../vendor/liefwork-desktop/src/library/frond.ts";
export { frondHierarchy, isFrondNodeId, realFolderId } from "../../vendor/liefwork-desktop/src/ingest/frond-hierarchy.ts";
export type { EngineConfig, WoodConfig } from "../../vendor/liefwork-desktop/src/library/index.ts";
export type { Plant, HierarchyInput, HierarchyNode } from "../../vendor/liefwork-desktop/src/types.ts";
export { mountPlant } from "../../vendor/liefwork-desktop/viewer/src/mount-plant.ts";
/** The app's structure-first build (spec §4.6): folders keep their shape and
 *  each folder's files become one counted run, filled in as the view reaches
 *  them. It is what draws the leaf-shaped envelopes round a folder's files and
 *  a frond's hull; a full plant has no runs, so none. A config that cannot
 *  reserve runs gets the full build and an empty index. */
export { buildCountPlantFromHierarchy } from "../../vendor/liefwork-desktop/viewer/src/count-build.ts";
export { canReserveRuns } from "../../vendor/liefwork-desktop/src/ingest/count-hierarchy.ts";
export type { RunFileIndex } from "../../vendor/liefwork-desktop/src/library/run-file-lookup.ts";
export type {
  PlantMountHandle,
  NodeRef,
  MountHandlers,
  MountOptions,
  EngineKnobs,
  DevKnobs,
} from "../../vendor/liefwork-desktop/viewer/src/mount-plant.ts";
export { defaultStylingConfig } from "../../vendor/liefwork-desktop/viewer/src/styling.ts";
export type { StylingConfig } from "../../vendor/liefwork-desktop/viewer/src/styling.ts";
export { meridian, meltemi, twilightDawn } from "../../vendor/liefwork-desktop/viewer/src/palettes.ts";
// The app's own look (15 December 2026: the plugin wears it, decision D1
// reversed): its desktop styling, and the theme + palette overlay it uses.
export { desktopStyling } from "../../vendor/liefwork-desktop/viewer/src/desktop-config.ts";
export { THEMES, withLook } from "../../vendor/liefwork-desktop/viewer/src/themes.ts";
export type { Palette } from "../../vendor/liefwork-desktop/viewer/src/palettes.ts";
export {
  liefworkEngineDefaults,
  liefworkStylingDefaults,
} from "../../vendor/liefwork-desktop/viewer/src/liefwork-defaults.ts";
import type { PlantMountHandle } from "../../vendor/liefwork-desktop/viewer/src/mount-plant.ts";
/** The live size controls a mount takes (text-sizing.ts). */
export type SizingKnobs = Parameters<PlantMountHandle["setSizingKnobs"]>[0];
// Pictures (pictures.ts): the app's thumbnail broker and image header reader,
// with the viewer's own types.
export type { PictureAsk, PictureSource } from "../../vendor/liefwork-desktop/viewer/src/pictures.ts";
export { extOf } from "../../vendor/liefwork-desktop/viewer/src/file-types.ts";
export { createThumbBroker } from "../../vendor/liefwork-desktop/app/src/thumbs/broker.ts";
export type { ThumbBrokerDeps } from "../../vendor/liefwork-desktop/app/src/thumbs/broker.ts";
export { BUCKET_PX, parseThumbUrl } from "../../vendor/liefwork-desktop/app/src/thumbs/thumb-url.ts";
export { HEADER_BYTES, imageDims } from "../../vendor/liefwork-desktop/app/src/browser/image-dims.ts";
