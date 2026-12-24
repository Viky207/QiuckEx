import type { Config } from "tailwindcss";
import quickexTailwindPreset from "@quickex/design-tokens/tailwind-preset";

const config: Config = {
  presets: [quickexTailwindPreset as Partial<Config>],
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  plugins: [],
};

export default config;
