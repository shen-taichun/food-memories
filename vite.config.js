import { defineConfig } from "vite";
import dotenv from "dotenv";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

dotenv.config({ path: ".env", quiet: true });

const requiredFirebaseKeys = [
  "VITE_FIREBASE_API_KEY",
  "VITE_FIREBASE_AUTH_DOMAIN",
  "VITE_FIREBASE_PROJECT_ID",
  "VITE_FIREBASE_STORAGE_BUCKET",
  "VITE_FIREBASE_MESSAGING_SENDER_ID",
  "VITE_FIREBASE_APP_ID"
];

const missingFirebaseKeys = requiredFirebaseKeys.filter((key) => !process.env[key]);

if (missingFirebaseKeys.length > 0) {
  throw new Error(`Missing Firebase environment fields: ${missingFirebaseKeys.join(", ")}`);
}

const projectRoot = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  base: "/food-memories/",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        student: resolve(projectRoot, "index.html"),
        teacher: resolve(projectRoot, "teacher.html")
      }
    }
  }
});

