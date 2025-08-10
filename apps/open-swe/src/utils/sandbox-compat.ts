/**
 * Compatibility utilities for handling both Daytona Sandbox and ISandbox types
 */
import { Sandbox } from "@daytonaio/sdk";
import { ISandbox } from "./local-sandbox/index.js";

export type CompatibleSandbox = Sandbox | ISandbox;

/**
 * Type guard to check if sandbox is ISandbox
 */
export function isISandbox(sandbox: CompatibleSandbox): sandbox is ISandbox {
  return 'files' in sandbox && typeof (sandbox as any).files === 'object';
}

/**
 * Type guard to check if sandbox is Daytona Sandbox
 */
export function isDaytonaSandbox(sandbox: CompatibleSandbox): sandbox is Sandbox {
  return 'clientConfig' in sandbox;
}

/**
 * Get sandbox ID from either type
 */
export function getSandboxId(sandbox: CompatibleSandbox): string {
  return sandbox.id;
}

/**
 * Execute command on either sandbox type
 */
export async function executeCommand(
  sandbox: CompatibleSandbox, 
  command: string, 
  workingDir?: string
): Promise<{ result: string; exitCode: number }> {
  if (isISandbox(sandbox)) {
    return await sandbox.process.executeCommand(command, workingDir);
  } else {
    return await sandbox.process.executeCommand(command, workingDir);
  }
}

/**
 * Read file from either sandbox type
 */
export async function readFile(sandbox: CompatibleSandbox, path: string): Promise<string> {
  if (isISandbox(sandbox)) {
    return await sandbox.files.readFile(path);
  } else {
    // For Daytona sandbox, use process execution as fallback
    const result = await sandbox.process.executeCommand(`cat "${path}"`);
    return result.result;
  }
}

/**
 * Write file to either sandbox type
 */
export async function writeFile(sandbox: CompatibleSandbox, path: string, content: string): Promise<void> {
  if (isISandbox(sandbox)) {
    return await sandbox.files.writeFile(path, content);
  } else {
    // For Daytona sandbox, use process execution as fallback
    await sandbox.process.executeCommand(`echo '${content.replace(/'/g, "'\"'\"'")}' > "${path}"`);
  }
}

/**
 * Git operations wrapper for either sandbox type
 */
export const gitOperations = {
  async clone(sandbox: CompatibleSandbox, repoUrl: string, targetDir: string, token?: string): Promise<void> {
    if (isISandbox(sandbox)) {
      return await sandbox.git.clone(repoUrl, targetDir, token);
    } else {
      return await sandbox.git.clone(repoUrl, targetDir, token);
    }
  },

  async add(sandbox: CompatibleSandbox, repoDir: string, files: string[]): Promise<void> {
    if (isISandbox(sandbox)) {
      return await sandbox.git.add(repoDir, files);
    } else {
      return await sandbox.git.add(repoDir, files);
    }
  },

  async commit(sandbox: CompatibleSandbox, repoDir: string, message: string, author?: { name: string; email: string }): Promise<void> {
    if (isISandbox(sandbox)) {
      await sandbox.git.commit(repoDir, message, author);
    } else {
      await sandbox.git.commit(repoDir, message, author?.name || 'openswe', author?.email || 'openswe@example.com');
    }
  },

  async push(sandbox: CompatibleSandbox, repoDir: string, remote: string, token?: string): Promise<void> {
    if (isISandbox(sandbox)) {
      return await sandbox.git.push(repoDir, remote, token);
    } else {
      return await sandbox.git.push(repoDir, remote, token);
    }
  },

  async pull(sandbox: CompatibleSandbox, repoDir: string, remote: string, token?: string): Promise<void> {
    if (isISandbox(sandbox)) {
      return await sandbox.git.pull(repoDir, remote, token);
    } else {
      return await sandbox.git.pull(repoDir, remote, token);
    }
  },

  async status(sandbox: CompatibleSandbox, repoDir: string): Promise<{ files: string[] }> {
    if (isISandbox(sandbox)) {
      return await sandbox.git.status(repoDir);
    } else {
      const result = await sandbox.git.status(repoDir);
      return { files: (result as any).files || [] };
    }
  }
};
