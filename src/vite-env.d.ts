/// <reference types="vite/client" />

// Force Vite to transform a worker that also has a public download URL.
declare module '*?import&worker&inline' {
  const createWorker: new (options?: { name?: string }) => Worker
  export default createWorker
}
