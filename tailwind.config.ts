import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      fontSize: {
        // 12px floor, same value as --fs-2xs in app/globals.css
        "2xs": ["0.75rem", { lineHeight: "1rem" }],
      },
      colors: {
        studio: {
          bg: "#f5f5f3",
          ink: "#111111",
        },
        admin: {
          ink: "#111827",
          canvas: "#f5f6f8",
          surface: "#ffffff",
          border: "rgba(17,24,39,0.08)",
          "border-strong": "rgba(17,24,39,0.14)",
          muted: "rgba(17,24,39,0.68)",
          faint: "rgba(17,24,39,0.62)",
        },
      },
    },
  },
  plugins: [],
};

export default config;