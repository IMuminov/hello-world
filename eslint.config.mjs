import next from "eslint-config-next";

const config = [
  ...next,
  { ignores: [".next/**", "node_modules/**", "demo/files/**", "playwright-report/**", "test-results/**"] },
  {
    // Tenant data must go through withOrg(). The unscoped system client is only for auth, org bootstrap,
    // migrations, jobs scheduling and the operator console.
    files: ["src/app/**/*.{ts,tsx}", "src/components/**/*.{ts,tsx}", "src/metrics/**/*.ts", "src/insights/**/*.ts", "src/ai/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", { paths: [{ name: "@/db/system", message: "Use withOrg() from @/db/client for tenant data." }] }],
    },
  },
];
export default config;
