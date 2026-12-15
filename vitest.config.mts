import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    include: ["tests/**/*.test.ts"],
    env: {
      ACTION_SIGNING_SECRET: "test-signing-secret",
      CHANNEL_CONFIG_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    },
  },
});
