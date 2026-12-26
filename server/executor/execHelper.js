import { exec, execFile, spawn } from "child_process";
import { promisify } from "util";
export const execAsync = promisify(exec);
export const execFileAsync = promisify(execFile);

export const MAX_OUTPUT_BYTES = 256 * 1024;

// Helper function to execute a command with stdin input and a timeout
export const execWithStdin = (
  command,
  args,
  input,
  timeoutMs = 5000,
  maxOutputBytes = MAX_OUTPUT_BYTES,
) => {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args);

    let stdout = "";
    let stderr = "";
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGKILL");
      reject(
        Object.assign(new Error("Execution timed out"), { type: "timeout" }),
      );
    }, timeoutMs);

    const handleOutputLimit = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill("SIGKILL");
      reject(
        Object.assign(new Error("Output Limit Exceeded"), {
          type: "output_limit",
        }),
      );
    };

    child.stdout.on("data", (chunk) => {
      if (settled) return;
      const chunkBytes = Buffer.isBuffer(chunk)
        ? chunk.length
        : Buffer.byteLength(chunk);
      stdoutBytes += chunkBytes;
      if (stdoutBytes > maxOutputBytes) {
        handleOutputLimit();
        return;
      }
      stdout += chunk;
    });

    child.stderr.on("data", (chunk) => {
      if (settled) return;
      const chunkBytes = Buffer.isBuffer(chunk)
        ? chunk.length
        : Buffer.byteLength(chunk);
      stderrBytes += chunkBytes;
      if (stderrBytes > maxOutputBytes) {
        handleOutputLimit();
        return;
      }
      stderr += chunk;
    });

    child.stdin.on("error", () => {});

    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(
        Object.assign(new Error(`${err.message}`), { type: "spawn_error" }),
      );
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      // Successful execution returns code 0, otherwise it's an error
      if (code === 0) {
        resolve(stdout);
      } else if (
        (code === 124 || code === 137 || code === 143) &&
        !stderr.trim()
      ) {
        reject(
          Object.assign(new Error("Execution timed out"), {
            type: "timeout",
            exitCode: code,
          }),
        );
      } else {
        reject(
          Object.assign(
            new Error(stderr.trim() || `Process exited with code ${code}`),
            {
              type: "runtime_error",
              exitCode: code,
              stderr: stderr.trim(),
            },
          ),
        );
      }
    });

    // Write the input to the child process's stdin and close it
    child.stdin.write(input);
    child.stdin.end();
  });
};

// Helper to extract the line number from an error message
const extractLineNumber = (message, offset) => {
  const match =
    message.match(/line (\d+)/) || message.match(/:(\d+)(?=:|\s|$)/);
  if (!match) return null;
  return Math.max(1, parseInt(match[1], 10) - offset);
};

// Helper function to adjust line numbers in error messages based on an offset
const adjustLineNumber = (message, offset) => {
  return message
    .replace(
      /line (\d+)/,
      (_, n) => `line ${Math.max(1, parseInt(n) - offset)}`,
    )
    .replace(
      /:(\d+)(?=:|\s|$)/,
      (_, n) => `:${Math.max(1, parseInt(n) - offset)}`,
    );
};

// Helper to check whether a message contains a line number
const containsLineNumber = (message) => {
  return /line (\d+)/.test(message) || /:(\d+)(?=:|\s|$)/.test(message);
};

// Helper to add line number in brackets if error line exists and it doesn't exist in the message
const addLineNumberToMessage = (message, errorLine) => {
  if (errorLine && !containsLineNumber(message)) {
    return `${message} (line ${errorLine})`;
  }
  return message;
};

// Helper function to clean up error messages based on language
export const cleanErrorMessage = (stderr, language, offset = 0) => {
  // If stderr is empty, return a generic message
  if (!stderr) {
    return { cleanMessage: "Unknown Runtime error", errorLine: null };
  }

  // Handle different languages
  if (language === "javascript") {
    const lines = stderr.split("\n");
    const errorLine = lines.find((l) =>
      /^\w*Error(\s?\[.*\])?:\s/.test(l.trim()),
    );
    const message = errorLine ? errorLine.trim() : stderr.trim().slice(0, 200);

    // Extract the line number from the error message
    const lineMatch =
      stderr.match(/^[^\n]*?:(\d+)$/m) || stderr.match(/:(\d+):\d+\)/);
    const rawLineNumber = lineMatch ? parseInt(lineMatch[1], 10) : null;
    const adjustedLine =
      rawLineNumber !== null ? Math.max(1, rawLineNumber - offset) : null;

    // Get the clean message with adjusted line number based on offset
    const cleanMessage = adjustLineNumber(message, offset);

    return {
      // Add line number to message if it doesn't already exist
      cleanMessage: addLineNumberToMessage(cleanMessage, adjustedLine),
      errorLine: adjustedLine,
    };
  }

  if (language === "python") {
    const rawLines = stderr.trim().split("\n");
    let lastFileIdx = -1;
    for (let i = rawLines.length - 1; i >= 0; i--) {
      if (rawLines[i].trim().startsWith('File "')) {
        lastFileIdx = i;
        break;
      }
    }
    const relevant =
      lastFileIdx !== -1 ? rawLines.slice(lastFileIdx) : rawLines;
    const message = relevant.filter((l) => l.trim().length > 0).join("\n");
    const cleanMessage = adjustLineNumber(message, offset);
    const adjustedLine = extractLineNumber(message, offset);
    return {
      cleanMessage: addLineNumberToMessage(cleanMessage, adjustedLine),
      errorLine: adjustedLine,
    };
  }

  if (language === "cpp") {
    const lines = stderr.split("\n");
    const errorLine = lines.find((l) => l.includes("error:"));
    const message = errorLine ? errorLine.trim() : stderr.trim().slice(0, 200);
    const adjustedLine = extractLineNumber(message, offset);
    const cleanMessage = adjustLineNumber(message, offset);
    return {
      cleanMessage: addLineNumberToMessage(cleanMessage, adjustedLine),
      errorLine: adjustedLine,
    };
  }
};
