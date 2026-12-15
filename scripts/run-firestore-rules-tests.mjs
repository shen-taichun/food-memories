import { existsSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const javaRoot = join(projectRoot, "tools", "java");
const emulatorRoot = join(projectRoot, "tools", "firebase-emulators");
const firebaseCli = join(projectRoot, "node_modules", "firebase-tools", "lib", "bin", "firebase.js");

const javaHomeEntry = readdirSync(javaRoot, { withFileTypes: true }).find((entry) => (
  entry.isDirectory() && existsSync(join(javaRoot, entry.name, "bin", "java.exe"))
));

if (!javaHomeEntry) {
  throw new Error("找不到專案內的免安裝 Java，無法啟動 Firestore Emulator。");
}

const javaHome = join(javaRoot, javaHomeEntry.name);
const pathSeparator = process.platform === "win32" ? ";" : ":";
const testCommand = "node --test tests/firestore.rules.test.js";
const result = spawnSync(process.execPath, [
  firebaseCli,
  "emulators:exec",
  "--only",
  "firestore",
  "--project",
  "food-memories-classroom",
  testCommand
], {
  cwd: projectRoot,
  env: {
    ...process.env,
    JAVA_HOME: javaHome,
    FIREBASE_EMULATORS_PATH: emulatorRoot,
    PATH: `${join(javaHome, "bin")}${pathSeparator}${process.env.PATH || ""}`
  },
  stdio: "inherit"
});

process.exit(result.status ?? 1);
