/** The vendored thumbnail code reads Vite's `import.meta.env` to warn in the
 *  app's dev build. Here it is always undefined (esbuild.config.mjs defines it
 *  so); this only types it. */
interface ImportMeta {
  readonly env?: { readonly DEV?: boolean };
}
