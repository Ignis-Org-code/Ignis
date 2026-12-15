/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Address of the API's WebSocket in production, e.g. wss://ignis-api.onrender.com (no /ws path). */
  readonly VITE_WS_URL?: string;
  /** "1" shows the example data (npm run dev:sample). */
  readonly VITE_SAMPLE_DATA?: string;
}
