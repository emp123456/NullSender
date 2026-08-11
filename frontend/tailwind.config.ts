import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./lib/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        null: {
          black: "#05060a",
          surface: "#0b0d14",
          edge: "#1a1d29",
        },
        violetd: {
          DEFAULT: "#5b21b6",
          soft: "#7c3aed",
          glow: "#a78bfa",
          deep: "#3b0764",
        },
      },
      boxShadow: {
        "glow-purple": "0 0 24px -6px rgba(124, 58, 237, 0.55)",
      },
      keyframes: {
        pulseSoft: {
          "0%, 100%": { opacity: "1" },
          "50%": { opacity: "0.55" },
        },
      },
      animation: {
        pulseSoft: "pulseSoft 1.8s ease-in-out infinite",
      },
    },
  },
  plugins: [],
};

export default config;
