import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

/** Shared lint rules for the framework-free and server-side TypeScript packages. */
export default tseslint.config({ ignores: ["dist/"] }, eslint.configs.recommended, {
  files: ["**/*.ts"],
  extends: [...tseslint.configs.strictTypeChecked],
  languageOptions: { parserOptions: { projectService: true } },
  rules: { "@typescript-eslint/explicit-module-boundary-types": "error" },
});
