// Font packages are CSS-only side-effect imports.
declare module '@fontsource-variable/oxanium';
declare module '@fontsource-variable/atkinson-hyperlegible-next';

interface ImportMetaEnv {
  /** "1" in the hosted build for the private alpha (hosted.ts). */
  readonly VITE_HOSTED?: string;
}
