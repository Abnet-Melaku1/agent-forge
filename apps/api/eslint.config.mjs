import shared from "@agentforge/config/eslint";

export default [
  ...shared,
  {
    files: ["**/*.ts"],
    // Nest modules are classes that hold nothing but their decorator.
    rules: { "@typescript-eslint/no-extraneous-class": ["error", { allowWithDecorator: true }] },
  },
];
