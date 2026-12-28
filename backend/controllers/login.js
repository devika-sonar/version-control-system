const fs = require("fs").promises;
const path = require("path");
const readline = require("readline");
const { exists, readConfig } = require("../utils/vcs");

function promptHiddenPassword(promptText = "Password: ") {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    const stdout = process.stdout;

    if (!stdin.isTTY) {
      const rl = readline.createInterface({ input: stdin, output: stdout, terminal: false });
      rl.once("line", (line) => {
        rl.close();
        resolve(line);
      });
      rl.once("error", reject);
      return;
    }

    stdout.write(promptText);
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");

    let password = "";

    const cleanup = () => {
      stdin.removeListener("data", onData);
      stdin.setRawMode(Boolean(wasRaw));
      stdin.pause();
    };

    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\n" || ch === "\r" || ch === "\u0004") {
          cleanup();
          stdout.write("\n");
          resolve(password);
          return;
        }
        if (ch === "\u0003") {
          cleanup();
          stdout.write("\n");
          reject(new Error("Password prompt cancelled."));
          return;
        }
        if (ch === "\u007f" || ch === "\b") {
          if (password.length > 0) {
            password = password.slice(0, -1);
          }
          continue;
        }
        password += ch;
      }
    };

    stdin.on("data", onData);
  });
}

async function loginCli(email, options = {}) {
  const repoPath = path.resolve(process.cwd(), ".apnaGit");
  const configPath = path.join(repoPath, "config.json");

  try {
    if (!(await exists(repoPath))) {
      console.error("No repository found (.apnaGit missing). Run 'init' first.");
      process.exitCode = 1;
      return false;
    }

    if (!email || !email.trim()) {
      console.error("Please provide your email address.");
      process.exitCode = 1;
      return false;
    }

    const config = await readConfig(repoPath);
    const apiUrl = (config.apiUrl || process.env.VCS_API_URL || "http://localhost:3000").replace(
      /\/$/,
      ""
    );

    const promptFn = options.promptPassword || promptHiddenPassword;
    const password = await promptFn("Password: ");

    if (!password) {
      console.error("Password cannot be empty.");
      process.exitCode = 1;
      return false;
    }

    const response = await fetch(`${apiUrl}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: email.trim(),
        password,
      }),
    });

    if (!response.ok) {
      let msg = `Login failed (${response.status}).`;
      try {
        const body = await response.json();
        if (body && body.message) {
          msg = body.message;
        }
      } catch {
        // Ignore JSON parse error on error response
      }
      console.error(msg);
      process.exitCode = 1;
      return false;
    }

    const data = await response.json();
    if (!data || !data.token) {
      console.error("Login response did not contain a token.");
      process.exitCode = 1;
      return false;
    }

    const updatedConfig = {
      ...config,
      token: data.token,
    };

    await fs.writeFile(configPath, JSON.stringify(updatedConfig, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
    await fs.chmod(configPath, 0o600);

    console.log(`Logged in as ${email.trim()}. Token saved to .apnaGit/config.json.`);
    return true;
  } catch (err) {
    console.error("Unable to login:", err.message);
    process.exitCode = 1;
    return false;
  }
}

module.exports = { loginCli, promptHiddenPassword };
