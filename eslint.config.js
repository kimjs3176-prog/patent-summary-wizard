import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

export default tseslint.config(
  // supabase/functions 는 Deno 코드라 CI의 deno check 가 따로 검사한다 (함수 파일을 고치면 Lovable 함수 배포가 필요해 여기서 손대지 않는다)
  // .claude 는 omd install-skills 가 설치한 제3자 스킬/훅 파일이라 앱 lint 대상이 아니다 (재설치로 갱신됨)
  { ignores: ["dist", ".oj-cache", "supabase/functions", ".claude"] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      "@typescript-eslint/no-unused-vars": "off",
    },
  },
);
