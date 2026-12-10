import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";

export default tseslint.config(
  {
    ignores: ["dist", "drizzle", "node_modules", ".acceptance/**", ".cache/**"],
  },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "no-restricted-imports": [
        "error",
        {
          paths: [
            "lucide-react",
            "react-icons",
            "@heroicons/react",
            "@heroicons/react/20/solid",
            "@heroicons/react/24/outline",
            "@heroicons/react/24/solid",
            "@tabler/icons-react",
            "phosphor-react",
            "@phosphor-icons/react",
          ],
        },
      ],
      "react-refresh/only-export-components": [
        "warn",
        { allowConstantExport: true },
      ],
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_" },
      ],
    },
  },
  {
    files: ["src/server/**", "tests/**", "src/providers/**"],
    languageOptions: {
      globals: globals.node,
    },
  },
);
