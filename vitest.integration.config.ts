import { mergeConfig } from "vitest/config";
import base from "./vitest.config";

// Rebuilds the throwaway test database once before the integration tests.
export default mergeConfig(base, {
  test: { globalSetup: ["./tests/integration/setup-database.ts"] },
});
