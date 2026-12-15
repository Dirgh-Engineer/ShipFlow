import { fork } from "node:child_process";
import { once } from "node:events";
export default async function setup() {
  const child = fork("tests/isolated.mjs", [], {
    execArgv: [],
    env: {
      NODE_ENV: "test",
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      TEMP: process.env.TEMP,
      TMP: process.env.TMP,
      SHIPFLOW_TEST_KEY: process.env.SHIPFLOW_TEST_KEY,
      SHIPFLOW_UI_PORT: process.env.SHIPFLOW_UI_PORT,
    },
  });
  const stop = () => {
    if (child.exitCode === null) child.kill();
  };
  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(Error("Fixture startup timeout")),
        15000,
      );
      child.once("message", () => {
        clearTimeout(timeout);
        resolve();
      });
      child.once("exit", () => {
        clearTimeout(timeout);
        reject(Error("Fixture stopped"));
      });
    });
  } catch (e) {
    stop();
    throw e;
  }
  return async () => {
    if (child.exitCode !== null) return;
    const done = once(child, "exit");
    stop();
    await done;
  };
}
