import { spawn } from "node:child_process";
const exe = process.argv.includes("--exe");
for (const file of [
  "quick-media",
  "quick014",
  "media013",
  "workspace013",
  "recovery013",
  "explorer0131",
]) {
  console.log("TEST", file, exe ? "packaged" : "development");
  const code = await new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [`tests/e2e/${file}.e2e.mjs`, ...(exe ? ["--exe"] : [])],
      { stdio: "inherit", windowsHide: true },
    );
    child.once("error", reject);
    child.once("exit", resolve);
  });
  if (code !== 0) process.exit(code || 1);
}
