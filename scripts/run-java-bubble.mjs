/**
 * Compile and run the Java bubble example with JDK on PATH or JAVA_HOME.
 *
 *   node scripts/run-java-bubble.mjs
 */
import { spawnSync, execSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const javaDir = join(root, "sdk", "java");
const outDir = join(javaDir, "out");

function findJavac() {
  const home = process.env.JAVA_HOME;
  if (home) {
    const cand = join(home, "bin", process.platform === "win32" ? "javac.exe" : "javac");
    if (existsSync(cand)) return cand;
  }
  const win = "C:\\Program Files\\Java\\jdk-26.0.2\\bin\\javac.exe";
  if (existsSync(win)) return win;
  try {
    execSync("javac -version", { stdio: "ignore", shell: true });
    return "javac";
  } catch {
    return null;
  }
}

const javac = findJavac();
if (!javac) {
  console.error(
    "javac not found. Install Oracle JDK 26 and open a new terminal, or set JAVA_HOME.",
  );
  process.exit(1);
}

const javaBin = javac.replace(/javac(\.exe)?$/i, "java$1");
mkdirSync(outDir, { recursive: true });

// shell:false so paths with spaces (Program Files) are not split
const compile = spawnSync(
  javac,
  [
    "-d",
    "out",
    "src/main/java/dev/algoverse/Trace.java",
    "src/main/java/dev/algoverse/AvList.java",
    "examples/BubbleSort.java",
  ],
  { cwd: javaDir, encoding: "utf8", shell: false, stdio: "inherit" },
);
if (compile.status !== 0) process.exit(compile.status ?? 1);

const run = spawnSync(javaBin, ["-cp", "out", "BubbleSort"], {
  cwd: javaDir,
  encoding: "utf8",
  shell: false,
  stdio: "inherit",
});
process.exit(run.status ?? 1);
